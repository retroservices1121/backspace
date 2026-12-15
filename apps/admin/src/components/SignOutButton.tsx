'use client';

export function SignOutButton() {
  return (
    <button
      type="button"
      onClick={async () => {
        await fetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
        window.location.href = '/login';
      }}
      className="mt-8 block w-full rounded px-3 py-2 text-left text-sm text-white/50 hover:bg-white/5 hover:text-white"
    >
      Sign out
    </button>
  );
}
