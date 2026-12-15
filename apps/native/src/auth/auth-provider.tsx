import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { emptySession, SessionContext, type Session } from './session';
import { signInWithAppleNative, appleSignInAvailable } from './social/apple';
import { googleConfigured, signInWithGoogleNative, signOutGoogle } from './social/google';
import {
  applyLogin, authPost, AuthApiError, clearSession, getAccessToken, loadSession, onSessionChange,
  type LoginResponse, type StoredSession,
} from './token-store';

function messageOf(error: unknown, fallback: string): string {
  if (error instanceof AuthApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

/** Backspace's own sign-in: Apple, Google and email one-time codes. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [stored, setStored] = useState<StoredSession | null>(null);
  const [flow, setFlow] = useState<Session['flow']>('idle');
  const [error, setError] = useState<string | null>(null);
  const [appleAvailable, setAppleAvailable] = useState(false);

  useEffect(() => {
    let alive = true;
    const unsubscribe = onSessionChange((next) => { if (alive) setStored(next); });
    loadSession().then((session) => { if (alive) { setStored(session); setReady(true); } });
    if (Platform.OS === 'ios') appleSignInAvailable().then((available) => { if (alive) setAppleAvailable(available); }).catch(() => undefined);
    return () => { alive = false; unsubscribe(); };
  }, []);

  const run = useCallback(async (phase: Session['flow'], work: () => Promise<void>, fallback: string, after: Session['flow'] = 'idle') => {
    setError(null);
    setFlow(phase);
    try {
      await work();
      setFlow(after);
    } catch (e) {
      setFlow('idle');
      const message = messageOf(e, fallback);
      if (message) setError(message);
      throw e;
    }
  }, []);

  const sendEmailCode = useCallback((email: string) => run('sending', async () => {
    await authPost('email/start', { email });
  }, 'We could not send the code. Try again.', 'code'), [run]);

  const verifyEmailCode = useCallback((email: string, code: string) => run('verifying', async () => {
    await applyLogin(await authPost<LoginResponse>('email/verify', { email, code }));
  }, 'That code is incorrect or has expired.'), [run]);

  const signInWithApple = useCallback(() => run('verifying', async () => {
    const result = await signInWithAppleNative();
    if (!result) return; // cancelled
    await applyLogin(await authPost<LoginResponse>('apple', { identityToken: result.identityToken, nonce: result.rawNonce }));
  }, 'Apple sign-in failed. Try again.'), [run]);

  const signInWithGoogle = useCallback(() => run('verifying', async () => {
    const idToken = await signInWithGoogleNative();
    if (!idToken) return; // cancelled
    await applyLogin(await authPost<LoginResponse>('google', { idToken }));
  }, 'Google sign-in failed. Try again.'), [run]);

  const logout = useCallback(async () => {
    setError(null);
    setFlow('idle');
    await signOutGoogle();
    await clearSession();
  }, []);

  const value = useMemo<Session>(() => ({
    ...emptySession,
    ready,
    configured: true,
    user: stored ? { id: stored.principal.id, email: stored.principal.email } : null,
    flow,
    error,
    appleAvailable,
    googleAvailable: googleConfigured,
    sendEmailCode,
    verifyEmailCode,
    signInWithApple,
    signInWithGoogle,
    getAccessToken,
    logout,
  }), [ready, stored, flow, error, appleAvailable, sendEmailCode, verifyEmailCode, signInWithApple, signInWithGoogle, logout]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
