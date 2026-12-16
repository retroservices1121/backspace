// Response-safe Prisma selections for API routes. The shared includes in
// types/prisma.ts use `author: { include: ... }`, which returns every User
// scalar (authId, legacyAuthId, primaryTradingWalletAddress, ...). API
// routes that return or broadcast other users should use these instead.
// Each one is a field subset of the matching types/prisma.ts shape, so web
// callers typed against those interfaces keep working.

import { Prisma } from '@prisma/client';

/** Public profile fields only. Never authId, legacyAuthId, wallets, email or DOB. */
export const publicUserSelect = Prisma.validator<Prisma.UserSelect>()({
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
});

export type PublicUser = Prisma.UserGetPayload<{ select: typeof publicUserSelect }>;

/** Minimal author fields for member lists and community owners. */
export const displayUser = {
  select: { id: true, uuid: true, name: true, username: true, verified: true, avatar: true },
} as const;

/**
 * Same as Message.include with a public author. `post` marks messages that back a community post
 * (clients must not offer chat edit/delete on those; the messages route rejects it).
 */
export const publicMessageInclude = Prisma.validator<Prisma.MessageInclude>()({
  author: { select: publicUserSelect },
  post: { select: { id: true, uuid: true } },
});

/** Same as Post.include with public author / message author. */
export const publicPostInclude = Prisma.validator<Prisma.PostInclude>()({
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
});

type AccuracyAuthor = { publicAccuracy: boolean; accuracy?: unknown };

/**
 * publicPostInclude always loads author.accuracy (Prisma can't select it
 * conditionally). Call this on every post before it leaves the API so the
 * stats are only serialized for authors who opted in (publicAccuracy).
 * Mutates and returns the same post(s); shape is unchanged (accuracy: null).
 */
export function redactPostAccuracy<T extends { author?: AccuracyAuthor | null }>(post: T): T;
export function redactPostAccuracy<T extends { author?: AccuracyAuthor | null }>(post: T | null): T | null;
export function redactPostAccuracy<T extends { author?: AccuracyAuthor | null }>(post: T | null): T | null {
  if (post?.author && !post.author.publicAccuracy && 'accuracy' in post.author) {
    post.author.accuracy = null;
  }
  return post;
}

export function redactPostsAccuracy<T extends { author?: AccuracyAuthor | null }>(posts: T[]): T[] {
  posts.forEach((p) => redactPostAccuracy(p));
  return posts;
}

/** Same as Comment.include with a public author. */
export const publicCommentInclude = Prisma.validator<Prisma.CommentInclude>()({
  author: { select: publicUserSelect },
  _count: { select: { likes: true } },
  likes: false,
});

/** Same as Conversation.include with public members. */
export const publicConversationInclude = Prisma.validator<Prisma.ConversationInclude>()({
  members: { select: publicUserSelect },
  messages: { include: { media: true } },
});
