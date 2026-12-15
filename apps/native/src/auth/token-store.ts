// Backspace session tokens on device.
//
// Access token (15 min) and refresh token (30-day sliding, rotated on every
// refresh) live in expo-secure-store. getAccessToken() refreshes shortly
// before expiry; refreshAfterUnauthorized() forces a rotation after a 401.
// Both are single-flight so concurrent requests share one refresh.

import * as SecureStore from 'expo-secure-store';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';

export const AUTH_API_BASE = (process.env.EXPO_PUBLIC_BACKSPACE_API_URL || 'https://backspace.to/api').replace(/\/+$/, '');

const KEY = 'backspace.auth.session.v1';
const REFRESH_EARLY_MS = 60 * 1000;

export type StoredSession = {
  accessToken: string;
  accessTokenExpiresAt: number;
  refreshToken: string;
  principal: { id: string; email: string | null };
};

export type LoginResponse = {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string | null;
  refreshTokenExpiresAt: string;
  principal: { id: string; email: string | null };
  hasProfile: boolean;
};

export class AuthApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Web builds (expo start --web) have no Keychain: keep the session in memory there.
let memory: string | null = null;
const storage = {
  get: async () => (Platform.OS === 'web' ? memory : SecureStore.getItemAsync(KEY)),
  set: async (value: string) => { if (Platform.OS === 'web') memory = value; else await SecureStore.setItemAsync(KEY, value); },
  remove: async () => { if (Platform.OS === 'web') memory = null; else await SecureStore.deleteItemAsync(KEY); },
};

let current: StoredSession | null = null;
let refreshInFlight: Promise<string | null> | null = null;
const listeners = new Set<(session: StoredSession | null) => void>();

function notify() { listeners.forEach((listener) => listener(current)); }

export function onSessionChange(listener: (session: StoredSession | null) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function currentSession(): StoredSession | null { return current; }

export async function loadSession(): Promise<StoredSession | null> {
  try {
    const raw = await storage.get();
    current = raw ? (JSON.parse(raw) as StoredSession) : null;
  } catch {
    current = null;
  }
  return current;
}

async function save(session: StoredSession | null) {
  current = session;
  if (session) await storage.set(JSON.stringify(session));
  else await storage.remove().catch(() => undefined);
  notify();
}

export async function authPost<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
  let response: Awaited<ReturnType<typeof fetch>>;
  try {
    response = await fetch(`${AUTH_API_BASE}/auth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body ?? {}),
    });
  } catch {
    throw new AuthApiError(0, 'Check your connection and try again.', 'network_error');
  }
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new AuthApiError(response.status, typeof data.error === 'string' ? data.error : 'Sign-in failed. Try again.', typeof data.code === 'string' ? data.code : undefined);
  }
  return data as T;
}

/** Stores a login/refresh response. Native always receives the refresh token in the body. */
export async function applyLogin(body: LoginResponse): Promise<StoredSession> {
  if (!body.refreshToken) throw new AuthApiError(500, 'Sign-in failed. Try again.', 'missing_refresh_token');
  const session: StoredSession = {
    accessToken: body.accessToken,
    accessTokenExpiresAt: Date.parse(body.accessTokenExpiresAt) || Date.now() + 10 * 60 * 1000,
    refreshToken: body.refreshToken,
    principal: body.principal,
  };
  await save(session);
  return session;
}

function refresh(): Promise<string | null> {
  if (!refreshInFlight) {
    const presented = current?.refreshToken;
    refreshInFlight = (async () => {
      if (!presented) return null;
      try {
        const body = await authPost<LoginResponse>('refresh', { refreshToken: presented });
        return (await applyLogin(body)).accessToken;
      } catch (error) {
        // A definitive rejection ends the session; network trouble keeps it for a retry.
        if (error instanceof AuthApiError && error.status === 401) await save(null);
        return null;
      }
    })().finally(() => { refreshInFlight = null; });
  }
  return refreshInFlight;
}

export async function getAccessToken(): Promise<string | null> {
  if (!current) return null;
  if (current.accessTokenExpiresAt - Date.now() > REFRESH_EARLY_MS) return current.accessToken;
  return refresh();
}

/** After a 401 for `rejectedToken`: rotate once (shared by concurrent callers) and return the new token. */
export async function refreshAfterUnauthorized(rejectedToken: string | null): Promise<string | null> {
  if (!current) return null;
  if (rejectedToken && current.accessToken !== rejectedToken) return current.accessToken; // someone already refreshed
  return refresh();
}

/** Revokes the server session (best effort) and clears the device. */
export async function clearSession(): Promise<void> {
  const session = current;
  if (session) {
    await authPost('logout', { refreshToken: session.refreshToken }, { Authorization: `Bearer ${session.accessToken}` }).catch(() => undefined);
  }
  await save(null);
}
