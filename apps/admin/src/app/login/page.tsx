'use client';

import { useState } from 'react';

export default function AdminLogin() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function call(path: string, body: unknown) {
    const res = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) throw new Error(data.error || 'Sign-in failed.');
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (step === 'email') {
        await call('email/start', { email: email.trim() });
        setStep('code');
      } else {
        await call('email/verify', { email: email.trim(), code: code.trim() });
        window.location.href = '/users';
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto mt-24 max-w-sm">
      <h1 className="mb-2 text-2xl font-semibold">Sign in</h1>
      <p className="mb-6 text-sm text-white/50">Use the email on your Backspace account. We&apos;ll send a 6-digit code.</p>
      <form onSubmit={submit} className="space-y-3">
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          disabled={step === 'code'}
          placeholder="you@backspace.to"
          className="w-full rounded border border-white/10 bg-black/40 px-3 py-2 text-sm text-white"
        />
        {step === 'code' && (
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="123456"
            className="w-full rounded border border-white/10 bg-black/40 px-3 py-2 font-mono text-sm tracking-widest text-white"
          />
        )}
        <button disabled={busy} className="w-full rounded bg-white/10 px-3 py-2 text-sm hover:bg-white/20 disabled:opacity-50">
          {busy ? '…' : step === 'email' ? 'Send code' : 'Verify'}
        </button>
        {step === 'code' && (
          <button type="button" onClick={() => { setStep('email'); setCode(''); }} className="text-xs text-white/50 hover:text-white">
            Use a different email
          </button>
        )}
        {error && <p className="text-sm text-red-400">{error}</p>}
      </form>
    </div>
  );
}
