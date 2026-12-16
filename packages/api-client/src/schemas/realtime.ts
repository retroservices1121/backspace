import { z } from 'zod';

/** POST /realtime/token: an Ably TokenRequest signed server-side (the API key never leaves the server). */
export const realtimeTokenRequestSchema = z
  .object({
    keyName: z.string(),
    clientId: z.string().optional(),
    capability: z.union([z.string(), z.record(z.string(), z.unknown())]).transform((value) => (typeof value === 'string' ? value : JSON.stringify(value))),
    timestamp: z.number(),
    nonce: z.string(),
    mac: z.string(),
    ttl: z.number().optional(),
  })
  .loose();

export type RealtimeTokenRequest = z.infer<typeof realtimeTokenRequestSchema>;
