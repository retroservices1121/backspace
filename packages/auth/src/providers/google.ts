// Google ID-token verification (native Google Sign-In and web Google
// Identity Services).
//
// Env: GOOGLE_CLIENT_IDS, comma separated. Include the web client ID (the
// `aud` of tokens from both web and the native SDK when it is configured
// with webClientId) and the iOS client ID.
//
// Nonce: optional. When the client sends one, the token must carry it
// (verbatim, or as its sha256 hex for clients that hash before handing it
// to Google).

import type { JWTVerifyGetKey } from 'jose';
import { AuthNotConfiguredError, IdentityTokenError } from '../errors';
import { lowerEmail, sha256Hex, verifyIdToken, type VerifiedIdentity } from './social';

export const GOOGLE_ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

export function googleAudiencesFromEnv(env: Record<string, string | undefined> = process.env): string[] {
  return (env.GOOGLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export async function verifyGoogleIdToken(
  idToken: unknown,
  options: { audiences: string[]; nonce?: unknown; getKey?: JWTVerifyGetKey; currentDate?: Date },
): Promise<VerifiedIdentity> {
  if (options.audiences.length === 0) throw new AuthNotConfiguredError('Google sign-in is not available.');
  const payload = await verifyIdToken(idToken, {
    jwksUrl: GOOGLE_JWKS_URL,
    getKey: options.getKey,
    issuer: GOOGLE_ISSUERS,
    audiences: options.audiences,
    currentDate: options.currentDate,
  });
  if (options.nonce !== undefined && options.nonce !== null && options.nonce !== '') {
    if (typeof options.nonce !== 'string') throw new IdentityTokenError('nonce_mismatch');
    const claim = payload.nonce;
    if (typeof claim !== 'string' || (claim !== options.nonce && claim !== sha256Hex(options.nonce))) {
      throw new IdentityTokenError('nonce_mismatch');
    }
  }
  // Third-party mailbox ownership can change after Google verifies it.
  const email = lowerEmail(payload.email);
  const domain = email?.match(/^[^@\s]+@([^@\s]+)$/)?.[1];
  const authoritative = !!domain && (domain === 'gmail.com' || domain === 'googlemail.com' ||
    (typeof payload.hd === 'string' && payload.hd.toLowerCase() === domain));
  return {
    provider: 'google',
    subject: payload.sub as string,
    email,
    emailVerified: payload.email_verified === true && authoritative,
  };
}
