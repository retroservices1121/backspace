import { z } from 'zod';
import { lenientArray } from './post';

const count = z.union([z.number(), z.string()]).nullable().optional().transform((value) => {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
});

/**
 * One row of GET /api/markets/conversations (apps/web/src/pages/api/markets/conversations.ts): a recent
 * public post matched to a live Gate market, with plain-text body (≤220 chars) and engagement counts.
 */
export const marketConversationSchema = z
  .object({
    uuid: z.string(),
    text: z.string().nullable().optional().transform((value) => value ?? ''),
    createdAt: z.string().optional(),
    author: z.object({ username: z.string(), name: z.string().nullable().optional(), verified: z.boolean().nullable().optional() }).loose(),
    engagement: z.object({ likes: count, comments: count, reposts: count }).loose().nullable().optional()
      .transform((value) => value ?? { likes: 0, comments: 0, reposts: 0 }),
    marketId: z.union([z.string(), z.number()]).transform(String).nullable().optional().transform((value) => value ?? null),
    market: z.object({ question: z.string(), imageUrl: z.string().nullable().optional(), status: z.string().optional() }).loose().nullable().optional()
      .transform((value) => value ?? null),
  })
  .loose();

export type MarketConversation = z.infer<typeof marketConversationSchema>;

export const marketConversationListSchema = lenientArray(marketConversationSchema);

export const marketSearchListSchema = lenientArray(z.object({
  id: z.string().min(1),
  question: z.string().min(1),
  imageUrl: z.string().nullable().catch(null),
  closesAt: z.string().pipe(z.coerce.date()).nullable().catch(null),
}));
