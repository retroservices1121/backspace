// Backspace-issued JWTs for CDP custom authentication.
//
// Server-only. Env (names only; never log values):
//   CDP_JWT_ISS           issuer, must match the CDP Portal custom-auth "Issuer"
//   CDP_JWT_AUD           audience, must match the CDP Portal "Audience"
//   CDP_JWT_KID           key id published in the JWKS
//   CDP_JWT_PRIVATE_KEY   PEM private key (RSA → RS256, EC P-256 → ES256).
//                         Literal "\n" sequences are accepted for one-line env.
//   CDP_JWT_TTL_SECONDS   optional, default 600, clamped to 60..86400
//
// The token only tells CDP which Backspace user is asking (`sub` = stable
// Backspace user id), so CDP can open that user's own embedded wallet on the
// client. It grants no signing power to the server: the server never sees
// the user's wallet key material and never calls CDP wallet write APIs.
// CDP_WALLET_SECRET is deliberately not used.
//
// Keep TypeScript 4.6 compatible: apps/web compiles this file.

import { createPrivateKey, createPublicKey, sign as cryptoSign, type KeyObject } from 'crypto';

export const CDP_JWT_DEFAULT_TTL_SECONDS = 600;
export const CDP_JWT_MIN_TTL_SECONDS = 60;
export const CDP_JWT_MAX_TTL_SECONDS = 86400;

export type CdpJwtAlg = 'RS256' | 'ES256';

export type CdpJwtConfig = {
  issuer: string;
  audience: string;
  keyId: string;
  alg: CdpJwtAlg;
  ttlSeconds: number;
  /** Closure, not a field, so logging the config cannot print the key. */
  signer: (input: string) => Buffer;
  publicJwk: () => Record<string, string>;
};

/** CDP custom auth is not configured. API routes map this to HTTP 503. */
export class CdpJwtNotConfiguredError extends Error {
  readonly code = 'CDP_JWT_NOT_CONFIGURED';
  readonly status = 503;

  constructor() {
    super('Trading wallet sign-in is not configured on this server.');
    this.name = 'CdpJwtNotConfiguredError';
    Object.setPrototypeOf(this, CdpJwtNotConfiguredError.prototype);
  }
}

type Env = Record<string, string | undefined>;

function processEnv(): Env {
  return typeof process !== 'undefined' && process.env ? (process.env as Env) : {};
}

export function isCdpJwtConfigured(env: Env = processEnv()): boolean {
  return Boolean((env.CDP_JWT_ISS || '').trim() && (env.CDP_JWT_AUD || '').trim()
    && (env.CDP_JWT_KID || '').trim() && (env.CDP_JWT_PRIVATE_KEY || '').trim());
}

function ttlFrom(raw: string | undefined): number {
  const parsed = Number((raw || '').trim());
  if (!Number.isFinite(parsed) || parsed <= 0) return CDP_JWT_DEFAULT_TTL_SECONDS;
  return Math.min(CDP_JWT_MAX_TTL_SECONDS, Math.max(CDP_JWT_MIN_TTL_SECONDS, Math.floor(parsed)));
}

/** Build config from a private key; derives alg and the public JWK. Throws on unsupported keys. */
export function cdpJwtConfigFromKey(
  privateKey: KeyObject,
  options: { issuer: string; audience: string; keyId: string; ttlSeconds?: number },
): CdpJwtConfig {
  if (privateKey.type !== 'private') throw new Error('CDP_JWT_PRIVATE_KEY must be a private key.');
  let alg: CdpJwtAlg;
  if (privateKey.asymmetricKeyType === 'rsa') {
    alg = 'RS256';
  } else if (privateKey.asymmetricKeyType === 'ec') {
    const jwk = createPublicKey(privateKey).export({ format: 'jwk' }) as { crv?: string };
    if (jwk.crv !== 'P-256') throw new Error('CDP_JWT_PRIVATE_KEY EC keys must use P-256 (ES256).');
    alg = 'ES256';
  } else {
    throw new Error('CDP_JWT_PRIVATE_KEY must be an RSA (RS256) or EC P-256 (ES256) key.');
  }
  const publicKey = createPublicKey(privateKey);
  const keyId = options.keyId;
  return {
    issuer: options.issuer,
    audience: options.audience,
    keyId,
    alg,
    ttlSeconds: options.ttlSeconds || CDP_JWT_DEFAULT_TTL_SECONDS,
    signer: (input) => {
      const bytes = new Uint8Array(Buffer.from(input, 'utf8'));
      return alg === 'RS256'
        ? cryptoSign('sha256', bytes, privateKey)
        : cryptoSign('sha256', bytes, { key: privateKey, dsaEncoding: 'ieee-p1363' });
    },
    publicJwk: () => {
      const jwk = publicKey.export({ format: 'jwk' }) as Record<string, string>;
      // Public members only. Never include d/p/q/dp/dq/qi.
      const base: Record<string, string> = alg === 'RS256'
        ? { kty: 'RSA', n: String(jwk.n), e: String(jwk.e) }
        : { kty: 'EC', crv: 'P-256', x: String(jwk.x), y: String(jwk.y) };
      return { ...base, kid: keyId, alg, use: 'sig' };
    },
  };
}

/** Read CDP_JWT_* env. Throws CdpJwtNotConfiguredError when incomplete or the key is unusable. */
export function readCdpJwtConfig(env: Env = processEnv()): CdpJwtConfig {
  if (!isCdpJwtConfigured(env)) throw new CdpJwtNotConfiguredError();
  const pem = (env.CDP_JWT_PRIVATE_KEY || '').trim().replace(/\\n/g, '\n');
  let key: KeyObject;
  try {
    key = createPrivateKey(pem);
  } catch {
    // Do not echo parser errors: they can include key material.
    throw new CdpJwtNotConfiguredError();
  }
  try {
    return cdpJwtConfigFromKey(key, {
      issuer: (env.CDP_JWT_ISS || '').trim(),
      audience: (env.CDP_JWT_AUD || '').trim(),
      keyId: (env.CDP_JWT_KID || '').trim(),
      ttlSeconds: ttlFrom(env.CDP_JWT_TTL_SECONDS),
    });
  } catch {
    throw new CdpJwtNotConfiguredError();
  }
}

function base64url(input: Buffer | string): string {
  return (typeof input === 'string' ? Buffer.from(input, 'utf8') : input)
    .toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export type CdpJwt = { token: string; expiresAt: number };

/**
 * Sign a custom-auth JWT for one Backspace user. Claims: iss, sub, aud,
 * iat, nbf, exp. `sub` must be the stable Backspace user id; changing it
 * would give the user a different (empty) wallet.
 */
export function signCdpJwt(config: CdpJwtConfig, subject: string, nowSeconds: number = Math.floor(Date.now() / 1000)): CdpJwt {
  if (!subject || typeof subject !== 'string') throw new Error('CDP JWT subject is required.');
  const exp = nowSeconds + config.ttlSeconds;
  const header = { alg: config.alg, typ: 'JWT', kid: config.keyId };
  const payload = { iss: config.issuer, sub: subject, aud: config.audience, iat: nowSeconds, nbf: nowSeconds - 5, exp };
  const input = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  return { token: `${input}.${base64url(config.signer(input))}`, expiresAt: exp };
}

/** Public JWKS for the CDP Portal. Contains no private members. */
export function cdpJwks(config: CdpJwtConfig): { keys: Array<Record<string, string>> } {
  return { keys: [config.publicJwk()] };
}
