import { z } from 'zod';
import { idSchema } from './user';

/**
 * Social schemas for posts, comments and their engagement endpoints. Server payloads are raw Prisma
 * includes (apps/web/src/types/prisma.ts `Post.include`, `Comment.include`) and change often, so most
 * objects are permissive and most fields are optional. BigInt ids arrive as strings (or numbers from older
 * routes); `idSchema` normalises both to a string.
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

/** A nullable string that reads as '' when missing. */
const textSchema = z.string().nullable().optional().transform((value) => value ?? '');

/** Viewer-scoped relation rows (likes, reposts, bookmarks): only the array length matters. */
const mineRowsSchema = z.array(z.unknown()).nullable().optional().transform((value) => value ?? []);

/**
 * Parses an array item by item and drops items that do not match, so one odd row never blanks a whole
 * list. Anything that is not an array (an empty body, `null`) reads as an empty list.
 */
export function lenientArray<T extends z.ZodType>(item: T) {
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

/** Media row (apps/web prisma `Media`). `host` is R2, URL, FIREBASE, SUPABASE or NONE. */
export const mediaSchema = z
  .object({
    id: idSchema.optional(),
    type: z.string().optional(),
    host: z.string(),
    path: z.string(),
    fileExtension: z.string().nullable().optional(),
  })
  .loose();

export type Media = z.infer<typeof mediaSchema>;

/** The author/user subset the social screens render. Never includes private fields. */
export const userLiteSchema = z
  .object({
    id: idSchema,
    uuid: z.string().optional(),
    username: z.string(),
    name: z.string().nullable().optional(),
    verified: z.boolean().nullable().optional(),
    accountType: z.string().nullable().optional(),
    avatar: mediaSchema.nullable().optional(),
  });

export type UserLite = z.infer<typeof userLiteSchema>;

const namedRowSchema = z.object({ id: idSchema, uuid: z.string().optional(), name: z.string() }).loose();

/** A community post's channel message (with its community and channel rows). */
export const postMessageSchema = z
  .object({
    author: userLiteSchema.nullish(),
    communityId: idSchema.nullable().optional(),
    channelId: idSchema.nullable().optional(),
    community: namedRowSchema.nullable().optional(),
    channel: namedRowSchema.extend({ readPermission: z.string().optional() }).nullable().optional(),
  })
  .loose();

export const postCountsSchema = z
  .object({ likes: countSchema, comments: countSchema, reposts: countSchema, bookmarks: countSchema })
  .loose();

/**
 * A feed / detail post. "Liked/reposted/bookmarked by me" is `likes.length > 0` etc.: the routes scope
 * those relations to the caller. `tokenId` (Dflow) is deliberately not modelled.
 */
export const postSchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    title: textSchema,
    text: textSchema,
    createdAt: z.string(),
    edited: z.boolean().nullable().optional(),
    enableComments: z.boolean().nullable().optional(),
    authorId: idSchema.nullable().optional(),
    author: userLiteSchema,
    media: lenientArray(mediaSchema),
    gateMarketId: z.string().nullable().optional(),
    canRead: z.boolean().optional(),
    profile: userLiteSchema.nullish(),
    profileId: idSchema.nullable().optional(),
    message: postMessageSchema.nullable().optional(),
    _count: postCountsSchema.nullable().optional().transform((value) => value ?? { likes: 0, comments: 0, reposts: 0, bookmarks: 0 }),
    likes: mineRowsSchema,
    reposts: mineRowsSchema,
    bookmarks: mineRowsSchema,
    viewCount: countSchema,
  })
  .loose();

export type Post = z.infer<typeof postSchema>;

export const postListSchema = lenientArray(postSchema);

/** GET /post answers `null` (or an empty body) when no post matches. */
export const postOrNullSchema = z.unknown().transform((value) => {
  const parsed = postSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
});

export const commentSchema = z
  .object({
    id: idSchema,
    uuid: z.string().optional(),
    text: textSchema,
    createdAt: z.string(),
    edited: z.boolean().nullable().optional(),
    postId: idSchema.nullable().optional(),
    author: userLiteSchema,
    _count: z.object({ likes: countSchema }).loose().nullable().optional().transform((value) => value ?? { likes: 0 }),
    likes: mineRowsSchema,
  })
  .loose();

export type Comment = z.infer<typeof commentSchema>;

export const commentListSchema = lenientArray(commentSchema);

/** Answer of the repost, bookmark and comment-like toggles: the new total and whether the caller is in it. */
export const toggleCountSchema = z.object({ count: countSchema, mine: z.boolean() }).loose();

export type ToggleCount = z.infer<typeof toggleCountSchema>;

export const viewCountSchema = z.object({ viewCount: countSchema }).loose();

/** Feed filters native exposes (apps/web/src/store/feedSlice.ts `FilterOptions`, minus Tokens). */
export type FeedFilter = 'accuracy' | 'discover' | 'following' | 'community' | 'recent';

/** Where a new post goes: the author's timeline, or a channel in a community they can write to. */
export type PostTarget =
  | { kind: 'profile' }
  | { kind: 'channel'; communityId: string; channelId: string };

export interface CreatePostInput {
  text: string;
  commentsEnabled: boolean;
  target: PostTarget;
  /** Media row id from `createPostMedia`. */
  mediaId?: string;
  /** Gate market id. */
  marketId?: string | null;
}

export interface UpdatePostInput {
  id: string;
  text: string;
  commentsEnabled: boolean;
  /** PUT /post overwrites the market link, so pass the post's current `gateMarketId` to keep it. */
  marketId?: string | null;
}

/** A community membership from GET /user/self, with the community's channels. */
export const membershipSchema = z
  .object({
    role: z.string().optional(),
    communityId: idSchema.optional(),
    community: z
      .object({
        id: idSchema,
        uuid: z.string().optional(),
        name: z.string(),
        /** Community.ownerId: the only proof of ownership (legacy OWNER member rows are not). */
        ownerId: idSchema.nullish(),
        archived: z.boolean().nullable().optional(),
        archivedAt: z.string().nullish(),
        channels: lenientArray(
          z
            .object({
              id: idSchema,
              uuid: z.string().optional(),
              name: z.string(),
              type: z.string().optional(),
              readPermission: z.string().optional(),
              writePermission: z.string().optional(),
            })
            .loose(),
        ),
      })
      .loose(),
  })
  .loose();

export type Membership = z.infer<typeof membershipSchema>;

const selfMembershipsSchema = z.object({ memberships: lenientArray(membershipSchema) }).loose();

/** Reads `memberships` out of a GET /user/self payload (already fetched); [] when absent. */
export function parseMemberships(self: unknown): Membership[] {
  const parsed = selfMembershipsSchema.safeParse(self);
  return parsed.success ? parsed.data.memberships : [];
}
