import { z } from 'zod';
import { idSchema } from './user';

/**
 * Profile, follow-graph and user-search schemas (phase d). Server payloads come from
 * apps/web/src/pages/api/user/profile.ts, users/[username]/*, follow and search/users. Objects are
 * permissive (unknown keys pass through) and only what the profile screens render is modelled.
 */

/** A count that may arrive as a number or a stringified BigInt; missing or invalid counts read as 0. */
const countSchema = z
  .union([z.number(), z.string()])
  .optional()
  .nullable()
  .transform((value) => {
    const n = typeof value === 'string' ? Number(value) : value;
    return typeof n === 'number' && Number.isFinite(n) ? n : 0;
  });

const textSchema = z.string().nullable().optional().transform((value) => value ?? '');

/** Viewer-scoped relation rows (likes, reposts, bookmarks): only the array length matters. */
const mineRowsSchema = z.array(z.unknown()).nullable().optional().transform((value) => value ?? []);

/** Parses an array item by item, dropping rows that do not match; a non-array reads as an empty list. */
function lenientList<T extends z.ZodType>(item: T) {
  return z.unknown().transform((value): z.output<T>[] => {
    if (!Array.isArray(value)) return [];
    const out: z.output<T>[] = [];
    for (const entry of value) {
      const parsed = item.safeParse(entry);
      if (parsed.success) out.push(parsed.data);
    }
    return out;
  });
}

/** Media row (prisma `Media`). `host` is R2, URL, FIREBASE, SUPABASE or NONE. */
export const profileMediaSchema = z
  .object({
    id: idSchema.optional(),
    type: z.string().optional(),
    host: z.string(),
    path: z.string(),
    fileExtension: z.string().nullable().optional(),
  })
  .loose();

export type ProfileMedia = z.infer<typeof profileMediaSchema>;

/**
 * Public user row: search results, follower/following lists and post authors. Never models private
 * fields (authId, wallets, email, DOB); `.strip()` drops anything the server sends beyond these.
 */
export const publicUserSchema = z
  .object({
    id: idSchema,
    uuid: z.string().optional(),
    username: z.string(),
    name: z.string().nullable().optional(),
    bio: z.string().nullable().optional(),
    verified: z.boolean().nullable().optional(),
    accountType: z.string().nullable().optional(),
    createdAt: z.string().optional(),
    avatar: profileMediaSchema.nullable().optional(),
  })
  .strip();

export type PublicUser = z.infer<typeof publicUserSchema>;

export const publicUserListSchema = lenientList(publicUserSchema);

const communityCardSchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    avatar: profileMediaSchema.nullable().optional(),
    banner: profileMediaSchema.nullable().optional(),
  })
  .loose();

export type ProfileCommunity = z.infer<typeof communityCardSchema>;

/** GET /user/profile `user`: the profile header. */
export const profileSchema = publicUserSchema.extend({
  banner: profileMediaSchema.nullable().optional(),
  featuredCommunity: communityCardSchema.nullable().optional(),
  communities: lenientList(communityCardSchema).optional(),
  _count: z
    .object({ posts: countSchema, followers: countSchema, following: countSchema, likesRecieved: countSchema })
    .nullable()
    .optional()
    .transform((value) => value ?? { posts: 0, followers: 0, following: 0, likesRecieved: 0 }),
});

export type Profile = z.infer<typeof profileSchema>;

/** `{ user: null }` when no user has that username. */
export const profileResponseSchema = z.object({ user: profileSchema.nullable() }).loose();

const namedRowSchema = z.object({ id: idSchema, uuid: z.string().optional(), name: z.string() }).loose();

/**
 * A profile-tab post (users/[username]/posts|media|likes). Same payload as the home feed, so this
 * mirrors the feed `Post` shape: viewer-scoped `likes`/`reposts`/`bookmarks` rows and `_count`.
 */
export const profilePostSchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    title: textSchema,
    text: textSchema,
    createdAt: z.string(),
    edited: z.boolean().nullable().optional(),
    enableComments: z.boolean().nullable().optional(),
    authorId: idSchema.nullable().optional(),
    author: publicUserSchema,
    media: lenientList(profileMediaSchema),
    gateMarketId: z.string().nullable().optional(),
    canRead: z.boolean().optional(),
    message: z
      .object({
        community: namedRowSchema.nullable().optional(),
        channel: namedRowSchema.nullable().optional(),
      })
      .loose()
      .nullable()
      .optional(),
    _count: z
      .object({ likes: countSchema, comments: countSchema, reposts: countSchema, bookmarks: countSchema })
      .loose()
      .nullable()
      .optional()
      .transform((value) => value ?? { likes: 0, comments: 0, reposts: 0, bookmarks: 0 }),
    likes: mineRowsSchema,
    reposts: mineRowsSchema,
    bookmarks: mineRowsSchema,
    viewCount: countSchema,
  })
  .loose();

export type ProfilePost = z.infer<typeof profilePostSchema>;

export const profilePostListSchema = lenientList(profilePostSchema);

/** users/[username]/replies: a comment plus a light copy of its parent post. */
export const profileReplySchema = z
  .object({
    id: idSchema,
    uuid: z.string().optional(),
    text: textSchema,
    createdAt: z.string(),
    author: publicUserSchema.nullable().optional(),
    likes: mineRowsSchema,
    _count: z.object({ likes: countSchema }).loose().nullable().optional(),
    post: z
      .object({
        id: idSchema,
        uuid: z.string(),
        text: textSchema,
        createdAt: z.string().optional(),
        author: publicUserSchema.nullable().optional(),
      })
      .loose()
      .nullable()
      .optional(),
  })
  .loose();

export type ProfileReply = z.infer<typeof profileReplySchema>;

export const profileReplyListSchema = lenientList(profileReplySchema);

/** PUT /follow body. The server takes the follower from the session; `accountId` is who to (un)follow. */
export interface SetFollowBody {
  accountId: string;
  follow: boolean;
}

/** PATCH /user body for the profile editor. Every field is optional; only sent keys are written. */
export interface UpdateProfileBody {
  name?: string;
  bio?: string;
}

export type ProfileMediaType = 'AVATAR' | 'BANNER';

/** GET /post?uuid=: one post, or null when it is missing or hidden from the viewer. */
export const profilePostOrNullSchema = z.unknown().transform((value): ProfilePost | null => {
  if (value === null || value === undefined) return null;
  const parsed = profilePostSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
});

/** POST/DELETE /post/{id}/repost|bookmark answer: the new total and whether the caller now has one. */
export const postToggleSchema = z.object({ count: countSchema, mine: z.boolean() }).loose();

export type PostToggle = z.infer<typeof postToggleSchema>;
