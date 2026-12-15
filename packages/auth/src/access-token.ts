// Backspace access tokens: ES256 JWTs, 15 minute lifetime.
//   iss https://backspace.to, aud backspace, sub = AuthPrincipal.id
//   (the value stored in User.authId), sid = session family id.

import { randomUUID, type KeyObject } from 'crypto';
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from 'jose';
import type { SigningKey } from './keys';

export const AUTH_ISSUER = 'https://backspace.to';
export const AUTH_AUDIENCE = 'backspace';
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;

export type AccessTokenClaims = { sub: string; sid: string; exp: number; iat: number };

export async function signAccessToken(
  key: SigningKey,
  subject: { sub: string; sid: string },
  now: number = Date.now(),
): Promise<{ token: string; expiresAt: Date }> {
  const iat = Math.floor(now / 1000);
  const exp = iat + ACCESS_TOKEN_TTL_SECONDS;
  const token = await new SignJWT({ sid: subject.sid })
    .setProtectedHeader({ alg: 'ES256', kid: key.kid, typ: 'JWT' })
    .setSubject(subject.sub)
    .setIssuer(AUTH_ISSUER)
    .setAudience(AUTH_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(exp)
    .setJti(randomUUID())
    .sign(key.privateKey);
  return { token, expiresAt: new Date(exp * 1000) };
}

/**
 * Verifies signature, issuer, audience, algorithm and expiry. `key` is the
 * local public key (web API) or a JWKS getter (admin, via the public JWKS).
 * Throws on any failure.
 */
export async function verifyAccessToken(
  token: string,
  key: KeyObject | JWTVerifyGetKey,
  options: { currentDate?: Date } = {},
): Promise<AccessTokenClaims> {
  const verifyOptions = {
    issuer: AUTH_ISSUER,
    audience: AUTH_AUDIENCE,
    algorithms: ['ES256'],
    currentDate: options.currentDate,
  };
  const { payload } = typeof key === 'function'
    ? await jwtVerify(token, key, verifyOptions)
    : await jwtVerify(token, key, verifyOptions);
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Access token has no subject.');
  if (typeof payload.sid !== 'string' || !payload.sid) throw new Error('Access token has no session id.');
  if (typeof payload.exp !== 'number' || typeof payload.iat !== 'number') throw new Error('Access token has no expiry.');
  return { sub: payload.sub, sid: payload.sid, exp: payload.exp, iat: payload.iat };
}

const remoteSets = new Map<string, JWTVerifyGetKey>();

/** Cached remote JWKS getter (jose caches keys and rate-limits refetches). */
export function remoteJwks(url: string): JWTVerifyGetKey {
  let set = remoteSets.get(url);
  if (!set) {
    set = createRemoteJWKSet(new URL(url), { cacheMaxAge: 60 * 60 * 1000, cooldownDuration: 30 * 1000 });
    remoteSets.set(url, set);
  }
  return set;
}
