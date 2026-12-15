import { createContext, useContext } from 'react';

export type SessionUser = { id: string; email: string | null };
export type Session = {
  ready: boolean;
  /** False only when the app has no API base URL (never in practice: it defaults to https://backspace.to/api). */
  configured: boolean;
  user: SessionUser | null;
  flow: 'idle' | 'sending' | 'code' | 'verifying';
  error: string | null;
  /** Sign in with Apple is offered (iOS with Apple ID available). */
  appleAvailable: boolean;
  /** Google client IDs are configured for this build. */
  googleAvailable: boolean;
  sendEmailCode: (email: string) => Promise<void>;
  verifyEmailCode: (email: string, code: string) => Promise<void>;
  signInWithApple: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  getAccessToken: () => Promise<string | null>;
  logout: () => Promise<void>;
};

export const emptySession: Session = {
  ready: true,
  configured: false,
  user: null,
  flow: 'idle',
  error: null,
  appleAvailable: false,
  googleAvailable: false,
  sendEmailCode: async () => { throw new Error('Sign-in is not configured.'); },
  verifyEmailCode: async () => { throw new Error('Sign-in is not configured.'); },
  signInWithApple: async () => { throw new Error('Sign-in is not configured.'); },
  signInWithGoogle: async () => { throw new Error('Sign-in is not configured.'); },
  getAccessToken: async () => null,
  logout: async () => undefined,
};

export const SessionContext = createContext<Session>(emptySession);
export function useSession() { return useContext(SessionContext); }
