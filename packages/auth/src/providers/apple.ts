// Sign in with Apple identity-token verification.
//
// Nonce: the client makes a random raw nonce, gives sha256(raw) (hex) to
// Apple, and sends raw to us. We require it and compare sha256(raw) with
// the token's `nonce` claim, so a captured token cannot be replayed.
//
// Env: APPLE_BUNDLE_ID (default 'to.backspace.app', the native app) and
// APPLE_WEB_SERVICE_ID (web Services ID, optional). Both are accepted
// audiences.

import type { JWTVerifyGetKey } from 'jose';
import { AuthNotConfiguredError, IdentityTokenError } from '../errors';
import { claimIsTrue, lowerEmail, sha256Hex, verifyIdToken, type VerifiedIdentity } from './social';

export const APPLE_ISSUER = 'https://appleid.apple.com';
export const APPLE_JWKS_URL = 'https://appleid.apple.com/auth/keys';

export function appleAudiencesFromEnv(env: Record<string, string | undefined> = process.env): string[] {
  const out = [env.APPLE_BUNDLE_ID?.trim() || 'to.backspace.app'];
  const web = env.APPLE_WEB_SERVICE_ID?.trim();
  if (web) out.push(web);
  return out;
}

export async function verifyAppleIdentityToken(
  idToken: unknown,
  options: { audiences: string[]; rawNonce: unknown; getKey?: JWTVerifyGetKey; currentDate?: Date },
): Promise<VerifiedIdentity & { isPrivateEmail: boolean }> {
  if (options.audiences.length === 0) throw new AuthNotConfiguredError();
  if (typeof options.rawNonce !== 'string' || options.rawNonce.length < 16 || options.rawNonce.length > 256) {
    throw new IdentityTokenError('nonce_required');
  }
  const payload = await verifyIdToken(idToken, {
    jwksUrl: APPLE_JWKS_URL,
    getKey: options.getKey,
    issuer: APPLE_ISSUER,
    audiences: options.audiences,
    currentDate: options.currentDate,
  });
  if (typeof payload.nonce !== 'string' || payload.nonce !== sha256Hex(options.rawNonce)) {
    throw new IdentityTokenError('nonce_mismatch');
  }
  return {
    provider: 'apple',
    subject: payload.sub as string,
    email: lowerEmail(payload.email),
    emailVerified: claimIsTrue(payload.email_verified),
    isPrivateEmail: claimIsTrue(payload.is_private_email),
  };
}
