// Admin session cookies and the upstream auth API.
//
// Admin signs in with the same Backspace accounts as the app (email code),
// by proxying to the web API's /api/auth/* endpoints. Tokens are kept in
// httpOnly, SameSite=Strict cookies on the admin origin. Edge-safe (used
// by middleware): no Node APIs here.
//
// Env:
//   AUTH_API_URL   web API base, default https://backspace.to/api
//   AUTH_JWKS_URL  access-token JWKS, default <AUTH_API_URL>/auth/jwks

export const ACCESS_COOKIE = 'bs_admin_at';
export const REFRESH_COOKIE = 'bs_admin_rt';

export function authApiUrl(): string {
  return (process.env.AUTH_API_URL || 'https://backspace.to/api').replace(/\/+$/, '');
}

export function authJwksUrl(): string {
  return process.env.AUTH_JWKS_URL || `${authApiUrl()}/auth/jwks`;
}

export type UpstreamLogin = {
  accessToken: string;
  accessTokenExpiresAt: string;
  refreshToken: string | null;
  refreshTokenExpiresAt: string;
};

type CookieJar = {
  set: (name: string, value: string, options: { httpOnly: boolean; secure: boolean; sameSite: 'strict'; path: string; maxAge: number }) => void;
};

function cookieOptions(maxAgeSeconds: number) {
  return { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict' as const, path: '/', maxAge: Math.max(0, Math.floor(maxAgeSeconds)) };
}

export function setSessionCookies(jar: CookieJar, login: UpstreamLogin): void {
  const now = Date.now();
  jar.set(ACCESS_COOKIE, login.accessToken, cookieOptions((Date.parse(login.accessTokenExpiresAt) - now) / 1000));
  if (login.refreshToken) {
    jar.set(REFRESH_COOKIE, login.refreshToken, cookieOptions((Date.parse(login.refreshTokenExpiresAt) - now) / 1000));
  }
}

export function clearSessionCookies(jar: CookieJar): void {
  jar.set(ACCESS_COOKIE, '', cookieOptions(0));
  jar.set(REFRESH_COOKIE, '', cookieOptions(0));
}

/** Seconds until the JWT's `exp` (unverified decode; only used to decide when to refresh). */
export function secondsUntilExpiry(token: string | undefined): number {
  if (!token) return -1;
  try {
    const payload = token.split('.')[1] ?? '';
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof json.exp === 'number' ? json.exp - Math.floor(Date.now() / 1000) : -1;
  } catch {
    return -1;
  }
}

export async function upstream(path: string, body: unknown, requestHeaders?: Headers, accessToken?: string): Promise<{ status: number; data: Record<string, unknown> }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const secret = process.env.ADMIN_PROXY_SECRET;
  const trusted = process.env.TRUST_PROXY ?? String(process.env.NODE_ENV === 'production');
  if (secret && trusted === 'true' && requestHeaders) {
    const ip = requestHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() || requestHeaders.get('x-real-ip');
    if (ip) {
      headers['X-Admin-Client-IP'] = ip;
      headers['X-Admin-Proxy-Secret'] = secret;
    }
  }
  const response = await fetch(`${authApiUrl()}/auth/${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body ?? {}),
    cache: 'no-store',
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: response.status, data };
}
