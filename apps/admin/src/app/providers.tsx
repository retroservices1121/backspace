'use client';

// Admin signs in with Backspace's own auth (see src/lib/session.ts and
// src/lib/auth.ts); no client-side identity provider is needed.
export function Providers({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
