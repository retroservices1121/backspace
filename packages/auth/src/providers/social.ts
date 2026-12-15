import { createHash } from 'crypto';
import { jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import { remoteJwks } from '../access-token';
import { IdentityTokenError } from '../errors';

export type SocialProvider = 'apple' | 'google';

export type VerifiedIdentity = {
  provider: SocialProvider;
  subject: string;
  /** Lowercased. Null when the token carries none. */
  email: string | null;
  emailVerified: boolean;
};

export function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function claimIsTrue(value: unknown): boolean {
  return value === true || value === 'true';
}

export async function verifyIdToken(
  idToken: unknown,
  options: { jwksUrl: string; getKey?: JWTVerifyGetKey; issuer: string | string[]; audiences: string[]; currentDate?: Date },
): Promise<JWTPayload> {
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 8192) {
    throw new IdentityTokenError('invalid_identity_token');
  }
  try {
    const { payload } = await jwtVerify(idToken, options.getKey ?? remoteJwks(options.jwksUrl), {
      issuer: options.issuer,
      audience: options.audiences,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub'],
      currentDate: options.currentDate,
    });
    if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('missing sub');
    return payload;
  } catch (error) {
    if (error instanceof IdentityTokenError) throw error;
    throw new IdentityTokenError('invalid_identity_token');
  }
}

export function lowerEmail(value: unknown): string | null {
  return typeof value === 'string' && value.includes('@') ? value.trim().toLowerCase() : null;
}
