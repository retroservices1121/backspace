// Browser session for Backspace's own sign-in.
//
// - The refresh token lives only in an httpOnly cookie (bs_refresh, path
//   /api/auth) set by the server for requests carrying
//   `X-Backspace-Client: web`; JavaScript never sees it.
// - The 15-minute access token is kept in memory and refreshed shortly
//   before expiry (single-flight), on page load, and after a 401.
// - Consumers: useSession() (React), getAccessToken() (axios, RTK Query,
//   Ably, CDP custom auth).

import { useEffect, useState } from 'react';
import { type TokenSession, sameSession, tokenSession } from '@backspace/shared';

export type SessionPrincipal = { id: string; email: string | null };

export type WebSession = {
  ready: boolean;
  principal: SessionPrincipal | null;
  hasProfile: boolean | null;
};

type LoginBody = {
  accessToken: string;
  accessTokenExpiresAt: string;
  principal: SessionPrincipal;
  hasProfile: boolean;
};

export class AuthRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const REFRESH_EARLY_MS = 60 * 1000;
const WEB_HEADERS = { 'Content-Type': 'application/json', 'X-Backspace-Client': 'web' };

let state: WebSession = { ready: false, principal: null, hasProfile: null };
let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let refreshInFlight: Promise<string | null> | null = null;
let refreshTimer: ReturnType<typeof setTimeout> | null = null;
const LOGOUT_PENDING = 'backspace.logout.pending';
let generation = 0;
let pending = false;

function logoutPending() {
  if (pending || typeof window === 'undefined') return pending;
  try {
    return window.localStorage.getItem(LOGOUT_PENDING) === '1';
  } catch {
    return document.cookie.split('; ').includes(LOGOUT_PENDING + '=1');
  }
}

function markPending(value: boolean) {
  pending = value;
  try {
    if (value) window.localStorage.setItem(LOGOUT_PENDING, '1');
    else window.localStorage.removeItem(LOGOUT_PENDING);
  } catch {
    // Some browsers allow first-party cookies while blocking local storage.
    if (typeof document !== 'undefined') {
      document.cookie = `${LOGOUT_PENDING}=1; Path=/; SameSite=Lax; Max-Age=${value ? 2592000 : 0}`;
    }
  }
}

let initStarted = false;
const listeners = new Set<() => void>();

function emit(next: Partial<WebSession>) {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
}

async function post<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  const response = await fetch(`/api/auth/${path}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { ...WEB_HEADERS, ...headers },
    body: JSON.stringify(body ?? {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new AuthRequestError(response.status, (data && (data.error as string)) || 'Sign-in failed. Try again.', data?.code);
  }
  return data as T;
}

function scheduleRefresh() {
  if (typeof window === 'undefined') return;
  if (refreshTimer) clearTimeout(refreshTimer);
  const delay = Math.max(5 * 1000, accessTokenExpiresAt - Date.now() - REFRESH_EARLY_MS);
  refreshTimer = setTimeout(() => { void refreshAccessToken(); }, delay);
}

function applyLogin(body: LoginBody, explicit = true) {
  if (explicit) {
    generation += 1;
    markPending(false);
  }
  accessToken = body.accessToken;
  accessTokenExpiresAt = Date.parse(body.accessTokenExpiresAt) || Date.now() + 10 * 60 * 1000;
  scheduleRefresh();
  emit({ ready: true, principal: body.principal, hasProfile: body.hasProfile });
}

function clearLocal() {
  accessToken = null;
  accessTokenExpiresAt = 0;
  if (refreshTimer) clearTimeout(refreshTimer);
  refreshTimer = null;
  emit({ ready: true, principal: null, hasProfile: null });
}

/** Rotates the refresh cookie and returns a new access token, or null when signed out. Single-flight. */
export function refreshAccessToken(): Promise<string | null> {
  if (logoutPending()) return Promise.resolve(null);
  if (!refreshInFlight) {
    const initial = generation;
    // Tabs share one rotating cookie. Read it only after the prior response has set its replacement.
    const rotate = () => post<LoginBody>('refresh', {});
    refreshInFlight = (typeof navigator !== 'undefined' && navigator.locks
      ? navigator.locks.request('backspace-refresh', rotate)
      : rotate())
      .then((body) => {
        if (initial !== generation || logoutPending()) return null;
        if (accessToken && !sameSession(tokenSession(accessToken), body.accessToken)) {
          // A different login replaced the shared cookie. Reset account-specific UI and caches.
          clearLocal();
          window.location.reload();
          return null;
        }
        applyLogin(body, false);
        return body.accessToken;
      })
      .catch((error) => {
        if (initial !== generation) return null;
        // Only a definitive 401 ends the session; network blips keep state.
        if (error instanceof AuthRequestError && error.status === 401) clearLocal();
        else if (!state.ready) emit({ ready: true });
        return null;
      })
      .finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export async function refreshAfterUnauthorized(origin: TokenSession): Promise<string | null> {
  if (!sameSession(origin, accessToken)) return null;
  const fresh = await refreshAccessToken();
  return fresh === accessToken && sameSession(origin, fresh) ? fresh : null;
}

/** Restores the session from the refresh cookie once per page load. */
export function initSession(): void {
  if (initStarted || typeof window === 'undefined') return;
  initStarted = true;
  if (logoutPending()) {
    void signOut().catch((error) => window.alert(error.message));
    return;
  }
  void refreshAccessToken();
}

/** Synchronous read of the current access token (may be close to expiry). */
export function currentAccessToken(): string | null {
  return accessToken;
}

/** A valid access token, refreshing first if it expires within a minute. */
export async function getAccessToken(): Promise<string | null> {
  if (accessToken && accessTokenExpiresAt - Date.now() > REFRESH_EARLY_MS) return accessToken;
  if (!state.principal && state.ready) return null;
  return refreshAccessToken();
}

export async function startEmailSignIn(email: string): Promise<void> {
  await post('email/start', { email });
}

export async function verifyEmailSignIn(email: string, code: string): Promise<void> {
  applyLogin(await post<LoginBody>('email/verify', { email, code }));
}

export async function signInWithGoogleIdToken(idToken: string, nonce?: string): Promise<void> {
  applyLogin(await post<LoginBody>('google', { idToken, nonce }));
}

export async function signInWithAppleIdentityToken(identityToken: string, rawNonce: string): Promise<void> {
  applyLogin(await post<LoginBody>('apple', { identityToken, nonce: rawNonce }));
}

/** Marks that the signed-in principal now has a User row (after onboarding). */
export function markHasProfile(): void {
  if (state.principal) emit({ hasProfile: true });
}

export async function linkEmail(email: string, code?: string) {
  const token = await getAccessToken();
  if (!token) throw new Error('Sign in again to link your email.');
  const id = state.principal?.id;
  const result = await post<LoginBody | { principal?: SessionPrincipal }>(
    code === undefined ? 'email/start' : 'email/verify',
    { email, code, link: true }, { Authorization: `Bearer ${token}` },
  );
  if (!id || state.principal?.id !== id) return;
  if ('accessToken' in result) return applyLogin(result);
  if (result.principal && result.principal.id === id) emit({ principal: result.principal });
}

/** Block cookie restoration until revocation succeeds or an explicit login replaces it. */
export async function signOut(): Promise<void> {
  const initial = ++generation;
  markPending(true);
  const token = accessToken;
  clearLocal();
  if (refreshInFlight) await refreshInFlight;
  if (initial !== generation) return;
  try {
    const result = await post<{ ok: boolean }>('logout', {}, token ? { Authorization: `Bearer ${token}` } : {});
    if (!result.ok) throw new Error('Logout was not confirmed.');
    if (initial === generation) markPending(false);
  } catch {
    throw new Error('Could not sign out on the server. Reconnect and reload to retry before leaving this device.');
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getSessionSnapshot(): WebSession {
  return state;
}

export function useSession(): WebSession {
  const [snapshot, setSnapshot] = useState<WebSession>(state);
  useEffect(() => {
    setSnapshot(state);
    return subscribe(() => setSnapshot(state));
  }, []);
  return snapshot;
}

// ─── Nonce helpers for Apple / Google on the web ──────────────────────

export function randomNonce(bytes = 32): string {
  const values = new Uint8Array(bytes);
  window.crypto.getRandomValues(values);
  return Array.from(values, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
