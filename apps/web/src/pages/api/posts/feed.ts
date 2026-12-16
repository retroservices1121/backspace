// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

// GET /posts/feed?filter=<discover|recent|following|community|accuracy>
//                 [&before=<post id>][&limit=<1..50>]
//
// Query params:
//   filter  required. Which feed to build (see FilterOptions).
//   before  optional. Id of the last post the client already has; the
//           response continues after it in the same sort order (Prisma
//           cursor + skip 1). Omit for the first page.
//   limit   optional. Page size, default 20 (the original fixed size),
//           clamped to 1..50.
// Response: Post[] (unchanged shape; nested users carry public fields
// only). Without before/limit the call is identical to the original web
// call (first 20 posts). A page shorter than `limit` means there is
// nothing more to load.
//
// Visibility: a post is visible when it is a profile post, lives in an
// EVERYONE-readable channel, or lives in a channel the caller can read
// (member of the community with role >= readPermission; see
// api2/access.ts). Gated posts never leak through any filter.

import { Permissions, Prisma } from '@prisma/client';
import { getReadableChannelsForUser } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { publicPostInclude } from '@src/api2/publicSelects';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { FilterOptions } from '@src/store/feedSlice';
import HttpStatus from 'http-status-codes';

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const FRESH_WINDOW_DAYS = 7;

function feedInclude(authId: string) {
  return {
    ...publicPostInclude,
    // Scope likes/reposts/bookmarks to the requesting user so the
    // client gets a zero/one-element array per row meaning "is
    // this mine." Counts come from _count regardless of viewer.
    likes:     { where: { user: { authId } } },
    reposts:   { where: { user: { authId } } },
    bookmarks: { where: { user: { authId } } },
  } satisfies Prisma.PostInclude;
}

type FeedPost = Prisma.PostGetPayload<{ include: ReturnType<typeof feedInclude> }>;

/** Public posts: profile posts and posts in EVERYONE-readable channels. */
const publicVisibility: Prisma.PostWhereInput[] = [
  { message: { channel: { readPermission: Permissions.EVERYONE } } },
  { profileId: { gte: 0 } },
];

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const {
      query: { filter, before, limit },
      authId,
    } = req;

    const beforeStr = typeof before === 'string' ? before : undefined;
    if (beforeStr !== undefined && !/^\d+$/.test(beforeStr)) {
      res.status(HttpStatus.BAD_REQUEST).end('invalid before');
      return;
    }
    const parsedLimit = typeof limit === 'string' ? parseInt(limit, 10) : NaN;
    const take = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

    const user = await prisma.user.findUnique({
      where: { authId },
      select: { id: true, following: { select: { accountId: true } } },
    });

    const base = {
      take,
      ...(beforeStr ? { cursor: { id: BigInt(beforeStr) }, skip: 1 } : {}),
      include: feedInclude(authId),
      // id tiebreak keeps the order deterministic so cursors never skip
      // or repeat rows with identical createdAt.
      orderBy: [
        { createdAt: Prisma.SortOrder.desc },
        { id: Prisma.SortOrder.desc },
      ],
    } satisfies Prisma.PostFindManyArgs;

    // Channels the caller may read (membership + readPermission). Only
    // needed by filters that go beyond public posts.
    const readableChannelIds = async (): Promise<bigint[]> =>
      user ? (await getReadableChannelsForUser(user.id)).map((ch) => ch.id) : [];

    let posts: FeedPost[] = [];

    switch (filter) {
      case FilterOptions.DISCOVER:
        posts = await prisma.post.findMany({
          ...base,
          where: { OR: publicVisibility },
        });
        break;
      case FilterOptions.RECENT: {
        // Everything the caller is allowed to see, newest first.
        const channelIds = await readableChannelIds();
        posts = await prisma.post.findMany({
          ...base,
          where: {
            OR: [...publicVisibility, { message: { channelId: { in: channelIds } } }],
          },
        });
        break;
      }
      case FilterOptions.FOLLOWING: {
        if (!user) break;
        // Posts *authored by* followed accounts (this used to compare
        // post.id to user ids by mistake), limited to what the caller may
        // read so following someone never exposes gated channel posts.
        const channelIds = await readableChannelIds();
        posts = await prisma.post.findMany({
          ...base,
          where: {
            authorId: { in: user.following.map((follow) => follow.accountId) },
            OR: [...publicVisibility, { message: { channelId: { in: channelIds } } }],
          },
        });
        break;
      }
      case FilterOptions.COMMUNITY: {
        if (!user) break;
        // Posts from the caller's communities, only in channels they can read.
        const channelIds = await readableChannelIds();
        posts = await prisma.post.findMany({
          ...base,
          where: { message: { channelId: { in: channelIds } } },
        });
        break;
      }
      case FilterOptions.ACCURACY: {
        // "For You" — rank visible posts by author's UserAccuracy.rankingScore.
        // Authors without an accuracy row sort to the bottom; recency is the
        // tiebreak so a brand-new platform with all-zero scores still produces
        // a sensible feed.
        //
        // Recency floor: cap the candidate set to posts from the last 7 days.
        // Without this, a single high-accuracy author from months ago would
        // dominate the feed forever — the calibration boost is supposed to
        // surface *current* signal, not pin a hall of fame to the top.
        //
        // Visibility filter mirrors DISCOVER (EVERYONE-readable + profile
        // posts) — the ranking change shouldn't expose gated content.
        const since = new Date(Date.now() - FRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000);
        posts = await prisma.post.findMany({
          ...base,
          orderBy: [
            { author: { accuracy: { rankingScore: Prisma.SortOrder.desc } } },
            { createdAt: Prisma.SortOrder.desc },
            { id: Prisma.SortOrder.desc },
          ],
          where: {
            createdAt: { gte: since },
            OR: publicVisibility,
          },
        });
        break;
      }
      default:
        console.error(`Unsupported Filter of ${filter}`);
        res.status(HttpStatus.BAD_REQUEST).end('unsupported filter');
        return;
    }

    res.json(posts);
  });

export default handler;
