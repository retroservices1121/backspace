'use client';

import { useState } from 'react';

export function SignOutButton() {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function signOut() {
    setPending(true);
    setFailed(false);
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (!response.ok || (await response.json()).ok !== true) throw new Error('Sign out failed');
      window.location.href = '/login';
    } catch {
      setPending(false);
      setFailed(true);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={pending}
        onClick={signOut}
        className="mt-8 block w-full rounded px-3 py-2 text-left text-sm text-white/50 hover:bg-white/5 hover:text-white"
      >
        {pending ? 'Signing out…' : 'Sign out'}
      </button>
      {failed && <p role="alert">Couldn’t confirm sign out. Please try again.</p>}
    </>
  );
}
