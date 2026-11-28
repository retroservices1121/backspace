import {
  type BrokerRequestOptions, type GateDepositFee, type GateDepositSignData, type GateWithdrawLimit,
  buildWithdrawConfirmation, checkWithdrawEcho, compareAmounts, decodeTypedDataHex,
  depositFeeBody, depositInstructions, depositSignDataBody, feesForNetwork,
  GateAccountError, gateNotConfigured, gateRegistrationRequired, isIdempotencyKey,
  isTxHash, mapGateError, normalizeFundingNetworks, parseAmount, prepareDeposit,
  selectFundingNetwork, splitSignature, withdrawSignDataBody, withdrawSubmitBody,
} from '@backspace/markets/server';
import { gateAccountDeps, gateDeviceType, resolveGateWallet, sendGateAccountError } from '@src/lib/gate/brokerAccount';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { createHash } from 'crypto';

const GET = ['', 'deposit/status', 'deposit/history', 'withdraw/status', 'withdraw/history'];
const POST = ['deposit/fee', 'deposit/sign_data', 'withdraw/preview', 'withdraw/sign_data', 'withdraw/submit'];

function invalid(code: string, message: string) {
  return new GateAccountError(400, code, message);
}

const handler = createHandler({ logRequestBody: false }).use(requireAuthMiddleware);
handler.use(async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const operation = [req.query.operation || []].flat().join('/');
  if (!GET.includes(operation) && !POST.includes(operation)) return res.status(404).end();
  const method = GET.includes(operation) ? 'GET' : 'POST';
  if (req.method !== method) {
    res.setHeader('Allow', method);
    return res.status(405).end();
  }

  try {
    if (!gateAccountDeps.configured()) throw gateNotConfigured();
    const walletAddress = await resolveGateWallet(req.authId);
    if (!walletAddress) throw gateRegistrationRequired();
    const client = gateAccountDeps.client();
    const deviceType = gateDeviceType(req.headers);
    const platform = <T>(path: string, options: BrokerRequestOptions = {}) => (
      client.platform<T>(path, { ...options, walletAddress, deviceType })
    );

    if (operation.endsWith('/history')) {
      const query = (['page', 'page_size'] as const).flatMap((name): Array<[string, string]> => {
        const value = req.query[name];
        if (value === undefined) return [];
        if (typeof value !== 'string' || !/^[1-9]\d{0,5}$/.test(value) || (name === 'page_size' && Number(value) > 100)) {
          throw invalid('invalid_page', 'Invalid pagination.');
        }
        return [[name, value]];
      });
      return res.json(await platform(operation, { query }));
    }
    if (operation === 'deposit/status') {
      const hash = req.query.tx_hash;
      if (!isTxHash(hash)) throw invalid('invalid_tx_hash', 'A transaction hash is required.');
      return res.json(await platform(operation, { query: [['tx_hash', hash]] }));
    }
    if (operation === 'withdraw/status') {
      const id = req.query.event_id;
      if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) throw invalid('invalid_event_id', 'A withdrawal event ID is required.');
      return res.json(await platform(operation, { query: [['event_id', id]] }));
    }

    const networks = normalizeFundingNetworks(await platform('networks', { query: [['asset', 'USDT']] }));
    const input = req.body ?? {};
    const action = operation.startsWith('withdraw/') ? 'withdraw' : 'deposit';
    const recommended = selectFundingNetwork(networks, action);
    if (!operation) {
      const fees = recommended.network ? await platform('fee') : null;
      return res.json({
        networks,
        recommended,
        recommendedWithdrawal: selectFundingNetwork(networks, 'withdraw'),
        instructions: recommended.network
          ? depositInstructions(recommended.network, walletAddress, feesForNetwork(fees, recommended.network.network))
          : null,
      });
    }
    const requested = input.confirmation ?? input;
    const network = networks.find((entry) => entry.network === requested.network);
    if (!network) throw invalid('invalid_network', 'Choose an enabled funding network.');

    if (action === 'deposit') {
      if (!network.depositEnabled || !network.walletBroadcastSupported) {
        throw invalid('deposit_disabled', 'Deposits are unavailable on this network.');
      }
      const amount = parseAmount(input.amount, network.decimals);
      if (!amount || (network.minDeposit && compareAmounts(amount, network.minDeposit) < 0)) {
        throw invalid('invalid_amount', 'Enter a valid deposit amount that meets the minimum.');
      }
      const fee = await platform<GateDepositFee>('deposit/fee', {
        method: 'POST', body: depositFeeBody(network, walletAddress, amount),
      });
      if (operation === 'deposit/fee') return res.json(fee);
      const data = await platform<GateDepositSignData>('deposit/sign_data', {
        method: 'POST', body: depositSignDataBody(network, walletAddress, amount, fee),
      });
      const prepared = prepareDeposit(network, walletAddress, amount, fee, data);
      if (!prepared.contractMatchesVault) throw new GateAccountError(502, 'gate_vault_mismatch', 'Gate returned an unexpected Vault address.');
      return res.json(prepared);
    }

    const [limits, fees] = await Promise.all([
      platform<GateWithdrawLimit>('withdraw_limit', { query: [['network', network.network]] }),
      platform('fee'),
    ]);
    const preview = buildWithdrawConfirmation(network, walletAddress, requested.amount, limits, feesForNetwork(fees, network.network));
    if ('error' in preview) throw invalid(preview.code, preview.error);
    const { confirmation } = preview;
    if (operation === 'withdraw/preview') return res.json(confirmation);
    const echo = checkWithdrawEcho(input, confirmation);
    if ('error' in echo) throw invalid(echo.code, echo.error);
    if (operation === 'withdraw/sign_data') {
      const signed = await platform<{ data: string; timestamp: number }>(operation, {
        method: 'POST', body: withdrawSignDataBody(confirmation),
      });
      const typedData = decodeTypedDataHex(signed.data);
      if (!Number.isSafeInteger(signed.timestamp) || signed.timestamp <= 0) throw new Error('Invalid Gate timestamp');
      return res.json({ typedData, timestamp: signed.timestamp });
    }

    const signature = splitSignature(input.signature);
    const { timestamp } = input;
    if (!signature || !Number.isSafeInteger(timestamp) || timestamp <= 0 || !isIdempotencyKey(req.headers['idempotency-key'])) {
      throw invalid('invalid_withdrawal', 'A signature, timestamp and Idempotency-Key are required.');
    }
    // Keep the upstream key stable for the signed attempt even if a client changes its retry key.
    const idempotencyKey = createHash('sha256')
      .update(JSON.stringify([walletAddress, network.network, timestamp, signature.r, signature.s]))
      .digest('hex');
    return res.json(await platform(operation, {
      method: 'POST', idempotencyKey, body: withdrawSubmitBody(confirmation, signature, timestamp),
    }));
  } catch (error) {
    sendGateAccountError(res, mapGateError(error));
    return undefined;
  }
});

export default handler;
