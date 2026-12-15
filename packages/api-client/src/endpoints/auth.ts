import { z } from 'zod';
import type { ApiClient } from '../client';

const claimResponseSchema = z.union([
  z.object({ claimed: z.literal(true), userId: z.string(), legacyAuthId: z.string() }),
  z.object({ claimed: z.literal(false), alreadyExists: z.literal(true), userId: z.string() }),
  z.object({ claimed: z.literal(false), reason: z.enum(['no_email', 'no_match']) }),
]);

/**
 * Compatibility check after a null /user/self. Older accounts are now linked at sign-in by verified email,
 * so the server only reports whether the caller already has a User row (`alreadyExists`) or not (`no_match`).
 */
export function claimAccount(client: ApiClient) {
  return client.request('/auth/claim', { method: 'POST', schema: claimResponseSchema });
}
