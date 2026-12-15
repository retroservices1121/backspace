import type { GateApi, GateWalletSigner } from '@backspace/markets';
import axios from '@src/lib/axios';
import { setOpenedCdpWallet } from './cdp';

export const gateCdpProjectId = process.env.NEXT_PUBLIC_CDP_PROJECT_ID;

export const webGateApi: GateApi = async (path, body, idempotencyKey) => {
  try {
    const { data } = await axios().request({
      url: `/native/markets${path}`, method: body === undefined ? 'GET' : 'POST', data: body,
      headers: { 'x-perp-device-type': '3', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    });
    return data;
  } catch (error) {
    const response = error as { response?: { data?: { error?: string; code?: string } } };
    const data = response.response?.data;
    throw Object.assign(new Error(data?.error || 'The trading request could not be completed.'), { code: data?.code });
  }
};

export async function openGateCdpWallet(): Promise<GateWalletSigner> {
  if (!gateCdpProjectId) throw new Error('Trading wallet sign-in is unavailable.');
  const cdp = await import('@coinbase/cdp-core');
  await cdp.initialize({
    projectId: gateCdpProjectId,
    ethereum: { createOnLogin: 'eoa' },
    customAuth: { getJwt: async () => (await webGateApi<{ token: string }>('/cdp/token')).token },
  });
  const { user } = await cdp.authenticateWithJWT();
  const evmAccount = user.evmAccountObjects?.[0]?.address;
  if (!evmAccount) throw new Error('Your embedded EVM wallet is unavailable.');
  const signer: GateWalletSigner = {
    address: evmAccount,
    signMessage: async (message) => (await cdp.signEvmMessage({ evmAccount, message })).signature,
    signTypedData: async (typedData) => (await cdp.signEvmTypedData({
      evmAccount, typedData: typedData as Parameters<typeof cdp.signEvmTypedData>[0]['typedData'],
    })).signature,
    sendTransaction: async (deposit, transaction, idempotencyKey) => (await cdp.sendEvmTransaction({
      evmAccount, network: deposit.cdpNetwork, idempotencyKey,
      transaction: { type: 'eip1559', chainId: transaction.chainId, to: transaction.to as `0x${string}`,
        data: transaction.data as `0x${string}`, value: BigInt(transaction.value) },
    })).transactionHash,
  };
  setOpenedCdpWallet(signer);
  return signer;
}
