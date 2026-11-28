import { useRef, useState } from 'react';
import { useQuery } from 'react-query';
import {
  type GateFundingOptions, type GateTradingAccount, type PreparedDeposit, type GateWithdrawPreview,
  gateAttemptKey, registerGateWallet, reviewGateDeposit, sendGateDeposit, signGateWithdrawal, withdrawalDetails, reconcileGateWithdrawal, renewGateWithdrawal, submitGateWithdrawal, pendingWithdrawalMessage,
} from '@backspace/markets';
import { gateCdpProjectId, openGateCdpWallet, webGateApi } from '@src/lib/wallet/providers/cdpGate';

const button = 'rounded-full bg-brand px-4 py-2 font-semibold text-white disabled:opacity-50';

export default function FundingPanel({ authId }: { authId: string }) {
  const account = useQuery(['gate-account', authId], () => webGateApi<GateTradingAccount>('/account'), { retry: false });
  const funding = useQuery(['gate-funding', authId], () => webGateApi<GateFundingOptions>('/funding'), {
    enabled: Boolean(account.data?.brokerConfigured && account.data.registered), retry: false,
  });
  const [amount, setAmount] = useState('');
  const [confirmation, setConfirmation] = useState<GateWithdrawPreview | null>(null);
  const [deposit, setDeposit] = useState<ReturnType<typeof reviewGateDeposit> | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const storageKey = `gate-withdrawal:${authId}:${account.data?.address}`;
  const storage = {
    get: async () => localStorage.getItem(storageKey),
    set: async (value: string) => { localStorage.setItem(storageKey, value); },
    remove: async () => { localStorage.removeItem(storageKey); },
  };
  const loadWithdrawal = () => reconcileGateWithdrawal(webGateApi, storage);
  const trackKey = ['gate-withdrawal', storageKey];
  const trackOptions = {
    enabled: Boolean(account.data?.brokerConfigured && account.data.registered && account.data.address),
    retry: false as const,
  };
  const activity = useQuery(trackKey, loadWithdrawal, {
    ...trackOptions, refetchInterval: (data) => data?.pending ? 5000 : false,
  });
  const pending = activity.data?.pending;
  const attempt = activity.data?.attempt;
  const expired = Boolean(attempt?.expiresAt && attempt.expiresAt <= Date.now());
  const reviewed = attempt?.input.confirmation ?? confirmation?.confirmation;

  async function confirmWithdrawal() {
    const current = await loadWithdrawal();
    if (current.attempt?.eventId || (current.pending && !current.attempt)) {
      setConfirmation(null);
      if (current.pending) setMessage(pendingWithdrawalMessage(current.pending));
      await activity.refetch();
      return;
    }
    if (!current.attempt && !confirmation) return;
    try {
      const signed = current.attempt ? await renewGateWithdrawal(webGateApi, current.attempt) : {
        input: await signGateWithdrawal(webGateApi, await openGateCdpWallet(), confirmation!),
        key: gateAttemptKey(),
        expiresAt: confirmation!.expiresAt,
      };
      setConfirmation(null);
      const eventId = await submitGateWithdrawal(webGateApi, storage, signed, !current.attempt);
      setAmount('');
      setMessage(`Withdrawal accepted. Event ${eventId}`);
    } finally {
      await activity.refetch();
    }
  }

  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setMessage('');
    setBusy(true);
    try { await action(); } catch (error) { setMessage(error instanceof Error ? error.message : 'Trading wallet request failed.'); } finally { lock.current = false; setBusy(false); }
  }

  const instructions = funding.data?.instructions;
  const withdraw = funding.data?.recommendedWithdrawal;
  const error = account.error || funding.error || activity.error;
  return <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
    <h2 className="text-lg font-semibold">Trading wallet</h2>
    {!gateCdpProjectId || account.data?.configured === false ? <p>Trading wallet setup is currently unavailable.</p> : null}
    {account.data?.configured && gateCdpProjectId && !account.data.registered && (
      <button className={button} disabled={busy} type="button" onClick={() => run(async () => {
        await registerGateWallet(webGateApi, await openGateCdpWallet());
        await account.refetch();
      })}>Enable trading</button>
    )}
    {instructions && <div className="space-y-2 text-sm">
      <p>Deposit {instructions.asset} on {instructions.network}. {funding.data?.recommended.fallback && 'Base deposits are unavailable.'}</p>
      <p>Trading wallet <span className="break-all font-mono">{instructions.walletAddress}</span></p>
      <p>Minimum {instructions.minDeposit ?? 'unavailable'} · Fee {instructions.depositFee ?? 'unavailable'}</p>
      {instructions.warnings.map((warning) => <p key={warning} className="text-ink-3">{warning}</p>)}
    </div>}
    {withdraw?.fallback && <p className="text-sm">Base withdrawals are unavailable. {withdraw.network && `Withdrawal network: ${withdraw.network.network}.`}</p>}
    {funding.data && !instructions && <p className="text-sm">Gate has no enabled EVM deposit network.</p>}
    {account.data?.configured && gateCdpProjectId && (instructions?.walletBroadcastSupported || withdraw?.network) && <>
      <label className="block">Amount <input className="ml-2 rounded border border-line bg-canvas p-2" inputMode="decimal"
        value={amount} disabled={busy || Boolean(deposit || confirmation)} onChange={(e) => setAmount(e.target.value)} /></label>
      {!deposit && !confirmation && <div className="flex flex-wrap gap-2">
        {instructions?.walletBroadcastSupported && <button className={button} disabled={busy || !amount} type="button" onClick={() => run(async () => {
          const details = await webGateApi<PreparedDeposit>('/funding/deposit/sign_data', { network: instructions.network, amount });
          setDeposit(reviewGateDeposit(details));
        })}>Review deposit</button>}
        {withdraw?.network && !pending && !attempt && activity.data && <button className={button} disabled={busy || !amount} type="button" onClick={() => run(async () => {
          const current = await loadWithdrawal();
          if (current.pending || current.attempt) {
            await activity.refetch();
            return;
          }
          setConfirmation(await webGateApi<GateWithdrawPreview>('/funding/withdraw/preview', { network: withdraw.network?.network, amount }));
        })}>Review withdrawal</button>}
      </div>}
    </>}
    {deposit && <div className="space-y-2">
      <p>Deposit {deposit.details.amount} {deposit.details.asset} on {deposit.details.network}</p>
      <p className="text-sm">Gate fee {deposit.details.fees.depositFee ?? 'unavailable'} · Native fee {deposit.details.fees.nativeFeeWei} wei, plus network gas.</p>
      <button className={button} disabled={busy} type="button" onClick={() => run(async () => {
        const hash = await sendGateDeposit(await openGateCdpWallet(), deposit);
        setDeposit(null);
        setAmount('');
        setMessage(`Deposit broadcast. Transaction ${hash}`);
      })}>Approve and send deposit</button>
    </div>}
    {pending && <p role="status">{pendingWithdrawalMessage(pending)}</p>}
    {reviewed && !deposit && <div className="space-y-2">
      <dl className="space-y-1 text-sm">{withdrawalDetails(reviewed).map(([label, value]) => (
        <div key={label}><dt className="text-ink-3">{label}</dt><dd className="break-all">{value}</dd></div>
      ))}</dl>
      {expired && !attempt?.eventId && <p>The signed review expired. Retrying checks the current terms and reuses the same signature.</p>}
      {!attempt?.eventId && (!pending || (attempt && !expired)) && <button className={button} disabled={busy || !account.data?.configured} type="button"
        onClick={() => run(confirmWithdrawal)}>{attempt ? 'Retry signed withdrawal' : 'Confirm withdrawal'}</button>}
    </div>}
    {(deposit || confirmation) && <button className="ml-2 underline" disabled={busy} type="button" onClick={() => {
      setConfirmation(null); setDeposit(null);
    }}>Close review</button>}
    {(message || error) && <p role="status" className="break-all text-sm">{message || (error instanceof Error ? error.message : 'Trading wallet request failed.')}</p>}
  </section>;
}
