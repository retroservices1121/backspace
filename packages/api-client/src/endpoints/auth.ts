import { z } from 'zod';
import type { ApiClient } from '../client';

const claimResponseSchema = z.union([
  z.object({ claimed: z.literal(true), userId: z.string(), legacyAuthId: z.string() }),
  z.object({ claimed: z.literal(false), alreadyExists: z.literal(true), userId: z.string() }),
  z.object({ claimed: z.literal(false), reason: z.enum(['no_email', 'no_match']) }),
]);

/** Claim a legacy account using the verified session identity. */
export function claimAccount(client: ApiClient) {
  return client.request('/auth/claim', { method: 'POST', schema: claimResponseSchema });
}
