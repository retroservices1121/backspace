import { z } from 'zod';
import { idSchema } from './user';

/**
 * Direct-message (DM) shapes returned by apps/web/src/pages/api/conversation/** and
 * GET /search/users/{q}. Schemas are lenient (Prisma BigInt ids may be strings or numbers, unknown keys
 * are dropped) and user objects keep display-only fields, so authId, wallets or emails never reach the
 * cache even if an older server sends full User rows (GET /user/self conversations still does).
 */

/** Media row (`{host, path}`); `host` is a StorageLocation enum (R2, URL, legacy hosts), not a URL. */
const dmMediaSchema = z.object({
  id: idSchema.optional(),
  type: z.string().optional(),
  host: z.string(),
  path: z.string(),
  fileExtension: z.string().optional(),
});

export type DmMedia = z.infer<typeof dmMediaSchema>;

/** A malformed or missing related row degrades to null instead of failing the whole payload. */
const optionalMedia = dmMediaSchema.nullable().optional().catch(null);

/** Display-only member of a conversation or user search result. */
export const dmUserSchema = z.object({
  id: idSchema,
  uuid: z.string().optional(),
  username: z.string().catch(''),
  name: z.string().nullable().optional().catch(null),
  verified: z.boolean().optional().catch(undefined),
  avatar: optionalMedia,
});

export type DmUser = z.infer<typeof dmUserSchema>;

/** DirectMessage row. `text` is a stringified Slate node tree (web ChatInput) or legacy plain text. */
export const directMessageSchema = z.object({
  id: idSchema,
  uuid: z.string().optional(),
  text: z.string().catch(''),
  createdAt: z.string(),
  authorId: idSchema,
  conversationId: idSchema,
  media: z.array(dmMediaSchema).optional().catch(undefined),
});

export type DirectMessage = z.infer<typeof directMessageSchema>;

/**
 * Conversation with members. `messages` is newest first: a page of up to DM_PAGE_SIZE from
 * GET /conversation/{id}, the latest message only from GET /conversation, absent from GET /user/self.
 */
export const conversationSchema = z.object({
  id: idSchema,
  uuid: z.string().optional(),
  name: z.string().nullable().optional().catch(null),
  createdAt: z.string().optional(),
  members: z.array(dmUserSchema).catch([]),
  messages: z.array(directMessageSchema).optional(),
});

export type Conversation = z.infer<typeof conversationSchema>;

export const conversationListSchema = z.array(conversationSchema);

/** POST /conversation and PUT /conversation/{id}/member answer with the bare Conversation row. */
export const conversationRowSchema = z.object({
  id: idSchema,
  uuid: z.string().optional(),
  name: z.string().nullable().optional().catch(null),
  createdAt: z.string().optional(),
});

export type ConversationRow = z.infer<typeof conversationRowSchema>;

/** DELETE /conversation/{id} answers `{ id }`. */
export const leftConversationSchema = z.object({ id: idSchema });

/** The part of GET /user/self that lists conversations (older servers without GET /conversation). */
export const selfConversationsSchema = z
  .object({ conversations: z.array(conversationSchema).optional().catch(undefined) })
  .nullable();

export const userSearchResultsSchema = z.array(dmUserSchema);

/** Messages per GET /conversation/{id} page (apps/web/src/lib/pagination.ts MESSAGES_PER_FETCH). */
export const DM_PAGE_SIZE = 20;
