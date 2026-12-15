import { useState } from 'react';
import { linkEmail } from '@src/lib/auth/client';
import { ButtonLarge } from 'styles/Buttons';

export default function LinkEmailForm() {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  return (
    <form className="flex flex-col gap-4" onSubmit={async (event) => {
      event.preventDefault();
      setBusy(true);
      setError('');
      try {
        await linkEmail(email.trim(), sent ? code : undefined);
        setSent(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Try again.');
      } finally {
        setBusy(false);
      }
    }}>
      <label>
        {sent ? `Enter the six-digit code sent to ${email}.` : 'Verify your email to finish your profile.'}
        {sent ? (
          <input className="w-full mt-2 p-3 rounded text-black" required inputMode="numeric" autoComplete="one-time-code"
            pattern="[0-9]{6}" maxLength={6} value={code} disabled={busy} onChange={e => setCode(e.target.value)} />
        ) : (
          <input className="w-full mt-2 p-3 rounded text-black" required type="email" autoComplete="email"
            value={email} disabled={busy} onChange={e => setEmail(e.target.value)} />
        )}
      </label>
      {error && <p role="alert">{error}</p>}
      <ButtonLarge type="submit" disabled={busy}>{sent ? 'Verify email' : 'Send code'}</ButtonLarge>
      {sent && <button type="button" disabled={busy} onClick={() => { setSent(false); setCode(''); setError(''); }}>
        Change email or request another code
      </button>}
    </form>
  );
}
