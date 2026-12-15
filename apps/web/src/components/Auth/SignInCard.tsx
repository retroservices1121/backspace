// Backspace sign-in: email + 6-digit code, Google (Google Identity
// Services) and Apple (Sign in with Apple JS). Google and Apple buttons are
// hidden unless their public client IDs are configured.
//
// Env (public):
//   NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID   Google OAuth web client ID
//   NEXT_PUBLIC_APPLE_WEB_SERVICE_ID   Apple Services ID for the web
//   NEXT_PUBLIC_APPLE_REDIRECT_URI     optional, default <origin>/auth/login

import React, { useEffect, useRef, useState } from 'react';
import {
  AuthRequestError, randomNonce, sha256Hex, signInWithAppleIdentityToken, signInWithGoogleIdToken,
  startEmailSignIn, verifyEmailSignIn,
} from '@src/lib/auth/client';

const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const APPLE_SERVICE_ID = process.env.NEXT_PUBLIC_APPLE_WEB_SERVICE_ID;
const APPLE_REDIRECT_URI = process.env.NEXT_PUBLIC_APPLE_REDIRECT_URI;

type GoogleId = {
  accounts: { id: {
    initialize: (options: Record<string, unknown>) => void;
    renderButton: (element: HTMLElement, options: Record<string, unknown>) => void;
  } };
};
type AppleId = {
  auth: {
    init: (options: Record<string, unknown>) => void;
    signIn: () => Promise<{ authorization?: { id_token?: string } }>;
  };
};

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Could not load sign-in. Check your connection.'));
    document.head.appendChild(script);
  });
}

function message(error: unknown): string {
  if (error instanceof AuthRequestError) return error.message;
  return 'Sign-in failed. Try again.';
}

export default function SignInCard({ disabled }: { disabled?: boolean }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const googleRef = useRef<HTMLDivElement>(null);

  const run = async (work: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    try { await work(); } catch (e) { setError(message(e)); } finally { setBusy(false); }
  };

  const sendCode = () => run(async () => {
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) throw new AuthRequestError(400, 'Enter a valid email address.');
    await startEmailSignIn(trimmed);
    setStep('code');
    setNotice(`We sent a 6-digit code to ${trimmed}. It expires in 10 minutes.`);
  });

  const verify = () => run(async () => {
    const digits = code.replace(/\D/g, '');
    if (digits.length !== 6) throw new AuthRequestError(400, 'Enter the 6-digit code from your email.');
    await verifyEmailSignIn(email.trim(), digits);
  });

  // Google Identity Services button
  useEffect(() => {
    if (!GOOGLE_CLIENT_ID || !googleRef.current) return;
    let cancelled = false;
    const nonce = randomNonce();
    loadScript('https://accounts.google.com/gsi/client').then(() => {
      const google = (window as unknown as { google?: GoogleId }).google;
      if (cancelled || !google || !googleRef.current) return;
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        nonce,
        ux_mode: 'popup',
        callback: (response: { credential?: string }) => {
          if (!response.credential) { setError('Google sign-in was cancelled.'); return; }
          void run(() => signInWithGoogleIdToken(response.credential as string, nonce));
        },
      });
      google.accounts.id.renderButton(googleRef.current, {
        theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: 360,
      });
    }).catch((e) => setError(message(e)));
    return () => { cancelled = true; };
  }, []);

  const signInWithApple = () => run(async () => {
    await loadScript('https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js');
    const apple = (window as unknown as { AppleID?: AppleId }).AppleID;
    if (!apple) throw new AuthRequestError(503, 'Apple sign-in is unavailable right now.');
    const rawNonce = randomNonce();
    apple.auth.init({
      clientId: APPLE_SERVICE_ID,
      scope: 'name email',
      redirectURI: APPLE_REDIRECT_URI || `${window.location.origin}/auth/login`,
      nonce: await sha256Hex(rawNonce),
      usePopup: true,
    });
    let idToken: string | undefined;
    try {
      idToken = (await apple.auth.signIn()).authorization?.id_token;
    } catch {
      throw new AuthRequestError(400, 'Apple sign-in was cancelled.');
    }
    if (!idToken) throw new AuthRequestError(400, 'Apple sign-in was cancelled.');
    await signInWithAppleIdentityToken(idToken, rawNonce);
  });

  const off = disabled || busy;

  return (
    <div>
      {step === 'email' ? (
        <div className="mt-6">
          <label htmlFor="signin-email" className="block text-[10px] font-mono uppercase tracking-[0.08em] text-ink-3 mb-1.5">
            Email
          </label>
          <div className="relative flex items-center h-[52px] rounded-[12px] bg-surface border border-line hover:border-line-2 focus-within:border-brand-2 transition-colors duration-150">
            <input
              id="signin-email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !off) void sendCode(); }}
              placeholder="you@email.com"
              type="email"
              autoComplete="email"
              style={{ background: 'transparent' }}
              className="flex-1 h-full pl-4 pr-2 text-[15px] text-ink placeholder:text-ink-3 outline-none font-display"
            />
            <button
              type="button"
              onClick={() => { void sendCode(); }}
              disabled={off}
              className="mr-1.5 h-[42px] px-4 rounded-[9px] bg-brand hover:bg-brand-2 text-ink text-[13px] font-semibold inline-flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed transition-colors duration-150"
            >
              {busy ? 'Sending…' : 'Continue'}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-6">
          {notice && <p className="text-[13px] text-ink-2 mb-3">{notice}</p>}
          <label htmlFor="signin-code" className="block text-[10px] font-mono uppercase tracking-[0.08em] text-ink-3 mb-1.5">
            Verification code
          </label>
          <div className="relative flex items-center h-[52px] rounded-[12px] bg-surface border border-line focus-within:border-brand-2">
            <input
              id="signin-code"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => { if (e.key === 'Enter' && !off) void verify(); }}
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              placeholder="123456"
              style={{ background: 'transparent', letterSpacing: '0.3em' }}
              className="flex-1 h-full pl-4 pr-2 text-[18px] text-ink placeholder:text-ink-3 outline-none font-mono"
            />
            <button
              type="button"
              onClick={() => { void verify(); }}
              disabled={off}
              className="mr-1.5 h-[42px] px-4 rounded-[9px] bg-brand hover:bg-brand-2 text-ink text-[13px] font-semibold disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {busy ? 'Checking…' : 'Verify'}
            </button>
          </div>
          <div className="mt-3 flex gap-4 text-[12px]">
            <button type="button" className="text-brand-2 hover:underline" disabled={off} onClick={() => { void sendCode(); }}>Resend code</button>
            <button type="button" className="text-ink-3 hover:underline" disabled={busy} onClick={() => { setStep('email'); setCode(''); setNotice(null); setError(null); }}>Use a different email</button>
          </div>
        </div>
      )}

      {(GOOGLE_CLIENT_ID || APPLE_SERVICE_ID) && (
        <>
          <div className="my-5 flex items-center gap-3">
            <span className="flex-1 h-px bg-line" />
            <span className="text-[10px] font-mono uppercase tracking-[0.12em] text-ink-3">or continue with</span>
            <span className="flex-1 h-px bg-line" />
          </div>
          <div className="flex flex-col items-stretch gap-2.5">
            {APPLE_SERVICE_ID && (
              <button
                type="button"
                onClick={() => { void signInWithApple(); }}
                disabled={off}
                className="h-[44px] rounded-full bg-white text-black text-[15px] font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <AppleMark /> Continue with Apple
              </button>
            )}
            {GOOGLE_CLIENT_ID && <div ref={googleRef} className="flex justify-center min-h-[44px]" />}
          </div>
        </>
      )}

      {error && <p role="alert" className="mt-4 text-[13px] text-pink-2">{error}</p>}
    </div>
  );
}

const AppleMark = () => (
  <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
    <path d="M16.4 12.7c0-2.3 1.9-3.4 2-3.5-1.1-1.6-2.8-1.8-3.4-1.9-1.4-.1-2.8.9-3.5.9-.7 0-1.9-.8-3.1-.8-1.6 0-3.1.9-3.9 2.4-1.7 2.9-.4 7.2 1.2 9.6.8 1.2 1.7 2.5 2.9 2.4 1.2 0 1.6-.8 3-.8s1.8.8 3.1.8c1.3 0 2.1-1.2 2.9-2.4.9-1.4 1.3-2.7 1.3-2.8-.1 0-2.5-.9-2.5-3.7zM14.3 5.8c.6-.8 1-1.9.9-3-1 0-2.1.6-2.8 1.4-.6.7-1.1 1.8-1 2.9 1.1.1 2.3-.6 2.9-1.3z" />
  </svg>
);
