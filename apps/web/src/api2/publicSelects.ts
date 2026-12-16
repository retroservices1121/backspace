// Response-safe Prisma selections for API routes. The shared includes in
// types/prisma.ts use `author: { include: ... }`, which returns every User
// scalar (authId, legacyAuthId, primaryTradingWalletAddress, ...). API
// routes that return or broadcast other users should use these instead.
// Each one is a field subset of the matching types/prisma.ts shape, so web
// callers typed against those interfaces keep working.

import { Prisma } from '@prisma/client';

/** Public profile fields only. Never authId, legacyAuthId, wallets, email or DOB. */
export const publicUserSelect = {
  id: true,
  uuid: true,
  createdAt: true,
  username: true,
  name: true,
  bio: true,
  verified: true,
  publicAccuracy: true,
  accountType: true,
  avatar: true,
} satisfies Prisma.UserSelect;

export type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

/** Same as Message.include with a public author. */
export const publicMessageInclude = {
  author: { select: publicUserSelect },
} satisfies Prisma.MessageInclude;

/** Same as Post.include with public author / message author. */
export const publicPostInclude = {
  media: true,
  author: {
    select: {
      ...publicUserSelect,
      accuracy: {
        select: {
          resolvedPositions: true,
          correctPositions: true,
          weightedBrierScore: true,
          rankingScore: true,
        },
      },
    },
  },
  message: {
    include: {
      community: true,
      channel: true,
      author: { select: publicUserSelect },
    },
  },
  // `profile: true` would return the full User row (authId, wallets, ...).
  profile: { select: publicUserSelect },
  comments: false,
  _count: {
    select: {
      likes: true,
      comments: true,
      reposts: true,
      bookmarks: true,
    },
  },
  likes: false,
  reposts: false,
  bookmarks: false,
} satisfies Prisma.PostInclude;

/** Same as Comment.include with a public author. */
export const publicCommentInclude = {
  author: { select: publicUserSelect },
  _count: { select: { likes: true } },
  likes: false,
} satisfies Prisma.CommentInclude;

/** Same as Conversation.include with public members. */
export const publicConversationInclude = {
  members: { select: publicUserSelect },
  messages: { include: { media: true } },
} satisfies Prisma.ConversationInclude;
