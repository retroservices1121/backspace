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
// Visibility: the same rule as post detail / profile tabs / comments
// (visiblePostWhere in api2/access.ts): profile posts, EVERYONE-readable
// channel posts (unless the caller is blocked in that community), and
// channels the caller can read. Gated posts never leak through any
// filter, and every post in a feed can be opened.

import { sendJson } from '@src/lib/sendJson';
import { Prisma } from '@prisma/client';
import { getReadableChannelsForUser, publicPostWhere, visiblePostWhere } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { FilterOptions } from '@src/store/feedSlice';
import HttpStatus from 'http-status-codes';

import { postInclude, publicPost, readablePost } from '@src/lib/postAccess';

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const FRESH_WINDOW_DAYS = 7;

// Public field subsets (api2/publicSelects) plus likes/reposts/bookmarks
// scoped to the requesting user, so each row carries a zero/one-element
// array meaning "is this mine." Counts come from _count regardless of viewer.
type FeedPost = Prisma.PostGetPayload<{ include: ReturnType<typeof postInclude> }>;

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
      include: postInclude(authId),
      // id tiebreak keeps the order deterministic so cursors never skip
      // or repeat rows with identical createdAt.
      orderBy: [
        { createdAt: Prisma.SortOrder.desc },
        { id: Prisma.SortOrder.desc },
      ],
    };

    const userId = user?.id ?? null;
    const publicVisibility = publicPostWhere(userId);
    // Second, independent visibility rule (lib/postAccess): also hides
    // posts in archived communities. Every filter must pass both.
    const visible = readablePost(authId);

    let posts: FeedPost[] = [];
    switch (filter) {
      case FilterOptions.DISCOVER:
        posts = await prisma.post.findMany({
          ...base,
          where: { AND: [{ OR: publicVisibility }, visible] },
        });
        break;
      case FilterOptions.RECENT: {
        // Everything the caller is allowed to see, newest first.
        posts = await prisma.post.findMany({
          ...base,
          where: { AND: [await visiblePostWhere(userId), visible] },
        });
        break;
      }
      case FilterOptions.FOLLOWING: {
        if (!user) break;
        // Posts *authored by* followed accounts (this used to compare
        // post.id to user ids by mistake), limited to what the caller may
        // read so following someone never exposes gated channel posts.
        posts = await prisma.post.findMany({
          ...base,
          where: {
            AND: [
              { authorId: { in: user.following.map((follow) => follow.accountId) } },
              await visiblePostWhere(user.id),
              visible,
            ],
          },
        });
        break;
      }
      case FilterOptions.COMMUNITY: {
        if (!user) break;
        // Posts from the caller's communities, only in channels they can read.
        const channelIds = (await getReadableChannelsForUser(user.id)).map((ch) => ch.id);
        posts = await prisma.post.findMany({
          ...base,
          where: { AND: [{ message: { channelId: { in: channelIds } } }, visible] },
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
            AND: visible,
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

    sendJson(res, posts.map(publicPost));
  });

export default handler;
