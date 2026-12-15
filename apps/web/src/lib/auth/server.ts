// Shared helpers for the /api/auth/* routes and the auth middleware.
// Server-only.

import { createHmac } from 'crypto';
import { isIP } from 'net';
import {
  AuthError, authRequestError, loadSigningKey, otpPepper, REFRESH_TOKEN_TTL_MS, signAccessToken, startSession,
  type IssuedSession, type SigningKey,
} from '@backspace/auth';
import prisma from '@src/api2/prisma';
import type { NextApiRequest, NextApiResponse } from 'next';
import { sessionStore } from './store';

export const REFRESH_COOKIE = 'bs_refresh';
/** Header the web app sends to use the httpOnly refresh cookie instead of body tokens. */
export const WEB_CLIENT_HEADER = 'x-backspace-client';

export type LoginResponse = {
  accessToken: string;
  accessTokenExpiresAt: string;
  /** Null for the web client, which gets it as an httpOnly cookie instead. */
  refreshToken: string | null;
  refreshTokenExpiresAt: string;
  principal: { id: string; email: string | null };
  hasProfile: boolean;
};

/** Signing key, or null after answering 503 (production without AUTH_JWT_PRIVATE_KEY). */
export function signingKeyOr503(res: NextApiResponse): SigningKey | null {
  try {
    return loadSigningKey();
  } catch (error) {
    sendAuthError(res, error);
    return null;
  }
}

export function emailCodePepper(key: SigningKey, linkId?: string): Buffer {
  // A link code cannot sign in or be used by a different principal.
  const pepper = otpPepper(process.env, key);
  return linkId ? createHmac('sha256', new Uint8Array(pepper)).update('link:' + linkId).digest() : pepper;
}

export function clientIp(req: NextApiRequest): string | null {
  const secret = process.env.ADMIN_PROXY_SECRET;
  const adminIp = req.headers['x-admin-client-ip'];
  if (secret && req.headers['x-admin-proxy-secret'] === secret && typeof adminIp === 'string' && isIP(adminIp)) return adminIp;
  const trusted = process.env.TRUST_PROXY ?? String(process.env.NODE_ENV === 'production');
  if (trusted === 'true') {
    const forwarded = req.headers['x-forwarded-for'];
    const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded)?.split(',')[0]?.trim();
    if (first && isIP(first)) return first;
    const real = req.headers['x-real-ip'];
    if (typeof real === 'string' && isIP(real)) return real;
  }
  return req.socket?.remoteAddress ?? null;
}

export function userAgent(req: NextApiRequest): string | null {
  const ua = req.headers['user-agent'];
  return typeof ua === 'string' ? ua.slice(0, 512) : null;
}

export function isWebClient(req: NextApiRequest): boolean {
  return req.headers[WEB_CLIENT_HEADER] === 'web';
}

export function validateAuthRequest(req: NextApiRequest, res: NextApiResponse): boolean {
  const status = authRequestError({
    contentType: req.headers['content-type'],
    origin: req.headers.origin,
    referer: req.headers.referer,
    host: req.headers.host,
    configuredOrigin: process.env.NEXT_PUBLIC_APP_URL,
    requiresOrigin: isWebClient(req) || !!req.headers.cookie,
  });
  if (!status) return true;
  res.status(status).json({ error: status === 415 ? 'Expected JSON.' : 'Untrusted origin.' });
  return false;
}

function cookieAttrs(maxAgeSeconds: number): string {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function setRefreshCookie(res: NextApiResponse, token: string): void {
  res.setHeader('Set-Cookie', `${REFRESH_COOKIE}=${token}; ${cookieAttrs(Math.floor(REFRESH_TOKEN_TTL_MS / 1000))}`);
}

export function clearRefreshCookie(res: NextApiResponse): void {
  res.setHeader('Set-Cookie', `${REFRESH_COOKIE}=; ${cookieAttrs(0)}`);
}

/** Refresh token from the body (native, admin proxy) or, for the web client, the httpOnly cookie. */
export function presentedRefreshToken(req: NextApiRequest): string | null {
  const fromBody = req.body && typeof req.body.refreshToken === 'string' ? req.body.refreshToken : null;
  if (fromBody) return fromBody;
  if (isWebClient(req)) {
    const cookie = req.cookies?.[REFRESH_COOKIE];
    if (typeof cookie === 'string' && cookie) return cookie;
  }
  return null;
}

export async function hasProfile(authId: string): Promise<boolean> {
  return (await prisma.user.count({ where: { authId } })) > 0;
}

export async function tokenResponse(
  req: NextApiRequest,
  res: NextApiResponse,
  key: SigningKey,
  issued: IssuedSession,
  principal: { id: string; email: string | null; emailVerified: boolean },
): Promise<LoginResponse> {
  const { token, expiresAt } = await signAccessToken(key, { sub: principal.id, sid: issued.session.familyId });
  const web = isWebClient(req);
  if (web) setRefreshCookie(res, issued.refreshToken);
  return {
    accessToken: token,
    accessTokenExpiresAt: expiresAt.toISOString(),
    refreshToken: web ? null : issued.refreshToken,
    refreshTokenExpiresAt: issued.session.expiresAt.toISOString(),
    principal: { id: principal.id, email: principal.emailVerified ? principal.email : null },
    hasProfile: await hasProfile(principal.id),
  };
}

/** Starts a new session family for the principal and answers with the login body. */
export async function completeLogin(
  req: NextApiRequest,
  res: NextApiResponse,
  key: SigningKey,
  principal: { id: string; email: string | null; emailVerified: boolean },
): Promise<void> {
  const issued = await startSession(sessionStore, principal.id, { ip: clientIp(req), userAgent: userAgent(req) });
  res.setHeader('Cache-Control', 'no-store');
  res.json(await tokenResponse(req, res, key, issued, principal));
}

export function sendAuthError(res: NextApiResponse, error: unknown): void {
  if (res.headersSent) return;
  res.setHeader('Cache-Control', 'no-store');
  if (error instanceof AuthError) {
    res.status(error.status).json({ code: error.code, error: error.message });
    return;
  }
  // eslint-disable-next-line no-console
  console.error('auth route failed', (error as Error)?.name);
  res.status(500).json({ code: 'auth_failed', error: 'Sign-in failed. Try again.' });
}

export function rateLimited(res: NextApiResponse, retryAfterSeconds: number): void {
  res.setHeader('Retry-After', String(retryAfterSeconds));
  res.status(429).json({ code: 'rate_limited', error: 'Too many attempts. Wait a moment and try again.', retryAfterSeconds });
}

/**
 * CORS for /api/auth/*: same-origin by default. ADMIN_ORIGIN (exact origin,
 * e.g. https://admin.backspace.to) may call them cross-origin without
 * credentials. Returns true when the request was a preflight and is done.
 */
export function applyAuthCors(req: NextApiRequest, res: NextApiResponse): boolean {
  const allowed = process.env.ADMIN_ORIGIN?.trim();
  const origin = req.headers.origin;
  if (allowed && origin === allowed) {
    res.setHeader('Access-Control-Allow-Origin', allowed);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return true;
  }
  return false;
}

// ─── Session revocation check for the auth middleware ────────────────
// Access tokens live 15 minutes; logout and refresh-token reuse revoke the
// family. The middleware checks the family with a short cache so a revoked
// session stops working within SESSION_CACHE_MS instead of at expiry.

const SESSION_CACHE_MS = 30 * 1000;
const SESSION_CACHE_MAX = 5000;
const sessionCache = new Map<string, { active: boolean; at: number }>();

export async function isSessionActive(principalId: string, familyId: string): Promise<boolean> {
  const cacheKey = `${principalId}|${familyId}`;
  const hit = sessionCache.get(cacheKey);
  const now = Date.now();
  if (hit && now - hit.at < SESSION_CACHE_MS) return hit.active;
  const live = await prisma.authSession.findFirst({
    where: { familyId, principalId, revokedAt: null, principal: { disabledAt: null } },
    select: { id: true },
  });
  if (sessionCache.size >= SESSION_CACHE_MAX) sessionCache.clear();
  sessionCache.set(cacheKey, { active: Boolean(live), at: now });
  return Boolean(live);
}

export function forgetSession(principalId: string, familyId: string): void {
  sessionCache.delete(`${principalId}|${familyId}`);
}
