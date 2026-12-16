import { z } from 'zod';
import { idSchema } from './user';

/**
 * Community, channel and channel-message shapes returned by the web API routes under
 * apps/web/src/pages/api/{communities,community,member,messages,channels,realtime}. Payloads are raw
 * Prisma includes (`Community.include`, `Message.include` in apps/web/src/types/prisma.ts), so we accept
 * additional fields but strip undeclared user and avatar fields before caching.
 */

/** A Media row (`Media{type, host, path, fileExtension}`); `host` is a StorageLocation enum, not a URL. */
export const mediaRowSchema = z
  .object({
    id: idSchema.optional(),
    type: z.string().optional(),
    host: z.string(),
    path: z.string(),
    fileExtension: z.string().optional(),
  });

export type MediaRow = z.infer<typeof mediaRowSchema>;

/** A related row that may be missing, null or (on bad data) malformed: malformed rows degrade to null. */
const optionalMedia = mediaRowSchema.nullable().optional().catch(null);

/** The safe, display-only part of a User row that community payloads include. */
export const communityUserSchema = z
  .object({
    id: idSchema.optional(),
    uuid: z.string().optional(),
    username: z.string().catch(''),
    name: z.string().catch(''),
    avatar: optionalMedia,
  });

export type CommunityUser = z.infer<typeof communityUserSchema>;

/**
 * Prisma `Permissions` enum (BLOCKED < EVERYONE < MEMBER < SUBSCRIBER < MODERATOR < ADMIN < OWNER). Kept
 * as a string so a new role does not break parsing; see `hasPermission` in the native app for ordering.
 */
export const permissionSchema = z.string();

export const channelSchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    name: z.string().catch(''),
    description: z.string().nullable().optional(),
    type: z.string().optional(),
    hidden: z.boolean().optional(),
    readPermission: permissionSchema,
    writePermission: permissionSchema.optional(),
    communityId: idSchema.optional(),
  })
  .loose();

export type Channel = z.infer<typeof channelSchema>;

export const memberSchema = z
  .object({
    id: idSchema.optional(),
    role: permissionSchema,
    userId: idSchema.optional(),
    communityId: idSchema.optional(),
    user: communityUserSchema.optional(),
  })
  .loose();

export type Member = z.infer<typeof memberSchema>;

/** GET /communities item (`Community.include`: avatar, banner, tiers, channels, members+user, owner). */
export const communitySchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    name: z.string().catch(''),
    description: z.string().nullable().optional(),
    allowJoin: z.boolean().optional(),
    archivedAt: z.string().nullish(),
    ownerId: idSchema.optional(),
    channelOrder: z.array(z.string()).nullable().optional(),
    avatar: optionalMedia,
    banner: optionalMedia,
    tiers: z.array(z.object({}).loose()).optional().catch([]),
    channels: z.array(channelSchema).optional().catch([]),
    members: z.array(memberSchema).optional().catch([]),
    owner: communityUserSchema.nullable().optional().catch(null),
  })
  .loose();

export type Community = z.infer<typeof communitySchema>;

/** GET /communities/trending item. */
export const trendingCommunitySchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    name: z.string().catch(''),
    description: z.string().nullable().optional(),
    avatar: optionalMedia,
    memberCount: z.number().catch(0),
  })
  .loose();

export type TrendingCommunity = z.infer<typeof trendingCommunitySchema>;

/** GET /community/{uuid}: public preview of a joinable, non-archived community (no rooms or members). */
export const communityPreviewSchema = trendingCommunitySchema.extend({ banner: optionalMedia });

export type CommunityPreview = z.infer<typeof communityPreviewSchema>;

/** POST /community 201 body. */
export const createdCommunitySchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    name: z.string(),
    description: z.string().nullable().optional(),
    channelUuid: z.string().optional(),
  })
  .loose();

export type CreatedCommunity = z.infer<typeof createdCommunitySchema>;

export interface CreateCommunityBody {
  name: string;
  description: string;
}

/** Name/description limits enforced by POST /community (apps/web/src/pages/api/community/index.ts). */
export const COMMUNITY_NAME_MIN = 2;
export const COMMUNITY_NAME_MAX = 60;
export const COMMUNITY_DESCRIPTION_MAX = 500;

/** A community channel message (`Message.include`: author + avatar). */
export const channelMessageSchema = z
  .object({
    id: idSchema,
    uuid: z.string(),
    text: z.string().catch(''),
    createdAt: z.string(),
    authorId: idSchema.optional(),
    author: communityUserSchema.nullable().optional().catch(null),
    channelId: idSchema.optional(),
    communityId: idSchema.optional(),
    /** Set when this message backs a community post; such messages are managed through /post, not chat. */
    post: z.object({ id: idSchema.optional(), uuid: z.string().optional() }).loose().nullable().optional().catch(null),
  })
  .loose();

export type ChannelMessage = z.infer<typeof channelMessageSchema>;

/** GET /channels/{id}: the channel row plus its latest messages (author without avatar). */
export const channelWithMessagesSchema = channelSchema.extend({
  messages: z.array(channelMessageSchema).optional().catch([]),
});

export type ChannelWithMessages = z.infer<typeof channelWithMessagesSchema>;

/** Page size of GET /messages/{channelId} (apps/web/src/lib/pagination.ts MESSAGES_PER_FETCH). */
export const CHANNEL_MESSAGES_PAGE_SIZE = 20;

/** POST /member/{communityId} and DELETE /member/{communityId} answer with the Member row. */
export const memberRowSchema = memberSchema.partial({ role: true });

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
