import { useRef, useState } from 'react';
import { useQuery } from 'react-query';
import { type GateTradingAccount, gateAttemptKey } from '@backspace/markets';
import { webGateApi } from '@src/lib/wallet/providers/cdpGate';
import Link from 'next/link';

export default function TradeTicket({ authId, tokenId, outcome, product }: {
  authId: string | null;
  tokenId?: string;
  outcome?: string;
  product: 'prediction' | 'event_contracts';
}) {
  const account = useQuery(['gate-account', authId], () => webGateApi<GateTradingAccount>('/account'), {
    enabled: Boolean(authId), retry: false,
  });
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const lock = useRef(false);
  const attempt = useRef<{ payload: string; id: string } | null>(null);

  async function placeOrder() {
    if (lock.current || !tokenId) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try {
      const order = { tokenId, product, side: 'BUY', orderMode: 'MARKET', orderType: 'FOK', totalCost: amount };
      const payload = JSON.stringify(order);
      if (attempt.current?.payload !== payload) attempt.current = { payload, id: gateAttemptKey() };
      const result = await webGateApi<{ accepted: boolean; filled: boolean; status: string }>('/orders', {
        ...order, clientOrderId: attempt.current.id,
      });
      attempt.current = null;
      setAmount('');
      setMessage(result.filled ? 'Order filled.' : result.accepted ? 'Order accepted by Gate.' : `Order status: ${result.status}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Order request failed.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <section className="space-y-3 rounded-2xl border border-line bg-surface p-5">
    <h2 className="text-lg font-semibold">Trade through Gate</h2>
    {!authId && <Link href="/auth/login?next=%2Fmarkets"><a className="text-brand-2">Sign in to trade</a></Link>}
    {authId && <Link href="/portfolio"><a className="text-brand-2">Trading wallet and funding</a></Link>}
    {account.data?.brokerConfigured && account.data.registered && tokenId && <form className="space-y-3" onSubmit={(event) => {
      event.preventDefault(); void placeOrder();
    }}>
      <label className="block">Buy {outcome} · Spend (USDT)
        <input className="mt-2 w-full rounded border border-line bg-canvas p-2" value={amount} inputMode="decimal"
          onChange={(event) => setAmount(event.target.value)} disabled={busy} />
      </label>
      <button type="submit" disabled={busy || !/^\d+(\.\d+)?$/.test(amount) || Number(amount) <= 0}
        className="rounded-full bg-brand px-4 py-2 font-semibold text-white disabled:opacity-50">Place market buy</button>
    </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
