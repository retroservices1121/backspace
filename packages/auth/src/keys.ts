// Access-token signing key.
//
// Env (names only; never log values):
//   AUTH_JWT_PRIVATE_KEY  EC P-256 private key, PKCS8 PEM. Literal "\n"
//                         sequences are accepted, as is base64 of the PEM.
//   AUTH_JWT_KID          key id published in /api/auth/jwks. Optional:
//                         derived from the public key when unset.
//
// Production with no key: loadSigningKey() throws AuthNotConfiguredError
// so auth endpoints answer 503. Never silently insecure.
// Non-production with no key: an ephemeral key is generated per process
// with a warning (tokens stop verifying on restart; that is fine in dev).

import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'crypto';
import { AuthNotConfiguredError } from './errors';

export type PublicJwk = {
  kty: string;
  crv?: string;
  x?: string;
  y?: string;
  kid: string;
  alg: 'ES256';
  use: 'sig';
};

export type SigningKey = {
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
  publicJwk: PublicJwk;
  /** Generated in-process because no key was configured (non-production only). */
  ephemeral: boolean;
};

type Env = Record<string, string | undefined>;

export function isProduction(env: Env = process.env): boolean {
  return env.NODE_ENV === 'production';
}

/** Accepts a PEM (with real or literal "\n" newlines) or base64 of a PEM. */
export function decodePem(value: string): string {
  const trimmed = value.trim();
  if (trimmed.includes('-----BEGIN')) return trimmed.replace(/\\n/g, '\n');
  const decoded = Buffer.from(trimmed, 'base64').toString('utf8').trim();
  if (!decoded.includes('-----BEGIN')) throw new Error('AUTH_JWT_PRIVATE_KEY is neither a PEM nor base64 of a PEM.');
  return decoded;
}

function deriveKid(publicKey: KeyObject): string {
  const der = publicKey.export({ format: 'der', type: 'spki' });
  return 'bs-' + createHash('sha256').update(new Uint8Array(der)).digest('base64url').slice(0, 16);
}

export function signingKeyFromPrivateKey(privateKey: KeyObject, kid?: string, ephemeral = false): SigningKey {
  if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('AUTH_JWT_PRIVATE_KEY must be an EC P-256 (prime256v1) key for ES256.');
  }
  const publicKey = createPublicKey(privateKey);
  const resolvedKid = kid && kid.trim() ? kid.trim() : deriveKid(publicKey);
  const jwk = publicKey.export({ format: 'jwk' }) as { kty: string; crv?: string; x?: string; y?: string };
  return {
    kid: resolvedKid,
    privateKey,
    publicKey,
    publicJwk: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, kid: resolvedKid, alg: 'ES256', use: 'sig' },
    ephemeral,
  };
}

let cached: SigningKey | null = null;
// Next can load separate module instances for different API routes in dev.
const dev = globalThis as typeof globalThis & { backspaceDevKey?: SigningKey };

/**
 * Loads (and caches) the signing key from env. Throws AuthNotConfiguredError
 * in production when the key is missing or unreadable.
 */
export function loadSigningKey(env: Env = process.env): SigningKey {
  if (cached) return cached;
  const raw = env.AUTH_JWT_PRIVATE_KEY;
  if (raw && raw.trim()) {
    try {
      cached = signingKeyFromPrivateKey(createPrivateKey({ key: decodePem(raw), format: 'pem' }), env.AUTH_JWT_KID);
    } catch (error) {
      // Never include the value in the message.
      // eslint-disable-next-line no-console
      console.error('AUTH_JWT_PRIVATE_KEY could not be loaded:', (error as Error).message);
      throw new AuthNotConfiguredError();
    }
    return cached;
  }
  if (isProduction(env)) throw new AuthNotConfiguredError();
  if (dev.backspaceDevKey) return dev.backspaceDevKey;
  // eslint-disable-next-line no-console
  console.warn('[auth] AUTH_JWT_PRIVATE_KEY is not set: using an ephemeral development signing key. Sessions end when the server restarts.');
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  dev.backspaceDevKey = signingKeyFromPrivateKey(privateKey, env.AUTH_JWT_KID || 'dev-ephemeral', true);
  return dev.backspaceDevKey;
}

/** Test hook. */
export function resetSigningKeyCache(): void {
  cached = null;
  delete dev.backspaceDevKey;
}

/** Public JWKS document for GET /api/auth/jwks. */
export function publicJwks(key: SigningKey): { keys: PublicJwk[] } {
  return { keys: [key.publicJwk] };
}
