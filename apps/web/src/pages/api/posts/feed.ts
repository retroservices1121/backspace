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
// Response: Post[] (unchanged shape). Without before/limit the call is
// identical to the original web call (first 20 posts). A page shorter
// than `limit` means there is nothing more to load.

import { Permissions, Prisma } from '@prisma/client';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { FilterOptions } from '@src/store/feedSlice';
import HttpStatus from 'http-status-codes';
import { resolve } from 'path';

import { Post, User } from 'types/prisma';

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const { 
      query: { filter, before, limit },
      authId,
    } = req;
    let posts : any[] = [];

    const beforeStr = typeof before === 'string' ? before : undefined;
    if (beforeStr !== undefined && !/^\d+$/.test(beforeStr)) {
      res.status(HttpStatus.BAD_REQUEST).end('invalid before');
      return;
    }
    const parsedLimit = typeof limit === 'string' ? parseInt(limit, 10) : NaN;
    const take = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(parsedLimit, 1), MAX_PAGE_SIZE)
      : DEFAULT_PAGE_SIZE;

    let user : User.DefaultUser = await prisma.user.findUnique({
      where: { authId },
      include: User.defaultArgs.include,
    });

    const postFindManyBase : Prisma.PostFindManyArgs = {
      take,
      ...(beforeStr ? { cursor: { id: BigInt(beforeStr) }, skip: 1 } : {}),
      include: {
        ...Post.include,
        // Scope likes/reposts/bookmarks to the requesting user so the
        // client gets a zero/one-element array per row meaning "is
        // this mine." Counts come from _count regardless of viewer.
        likes:     { where: { user: { authId } } },
        reposts:   { where: { user: { authId } } },
        bookmarks: { where: { user: { authId } } },
      },
      // id tiebreak keeps the order deterministic so cursors never skip
      // or repeat rows with identical createdAt.
      orderBy: [
        { createdAt: Prisma.SortOrder.desc },
        { id: Prisma.SortOrder.desc },
      ],
    };

    switch (filter) {
      case FilterOptions.DISCOVER:
        posts = await prisma.post.findMany({
          ...postFindManyBase,
          where: {
            OR: [
              {
                message: {
                  channel: {
                    readPermission: Permissions.EVERYONE,
                  },
                },
              },
              {
                profileId: { //exists check
                  gte: 0,
                },
              },
            ],
          },
        });
        break;
      case FilterOptions.RECENT:
        posts = await prisma.post.findMany({
          ...postFindManyBase,
        });
        break;
      case FilterOptions.FOLLOWING:
        if (!user) break;
        posts = await prisma.post.findMany({
          ...postFindManyBase,
          // Posts *authored by* followed accounts (this used to compare
          // post.id to user ids by mistake). Same visibility as DISCOVER,
          // plus posts in communities the caller belongs to, so following
          // someone never exposes gated channel posts.
          where: {
            authorId: { in: user.following?.map((follow) => follow.accountId) ?? [] },
            OR: [
              { message: { channel: { readPermission: Permissions.EVERYONE } } },
              { profileId: { gte: 0 } },
              { message: { communityId: { in: user.memberships?.map((m) => m.communityId) ?? [] } } },
            ],
          },
        });
        break;
      case FilterOptions.COMMUNITY:
        if (!user) break;
        posts = await prisma.post.findMany({
          ...postFindManyBase,
          where: {
            message: {
              communityId: { in: user.memberships?.map((each) => each.communityId) },
            },
          },
        });
        break;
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
        const FRESH_WINDOW_DAYS = 7;
        const since = new Date(Date.now() - FRESH_WINDOW_DAYS * 24 * 60 * 60 * 1000);
        posts = await prisma.post.findMany({
          ...postFindManyBase,
          orderBy: [
            { author: { accuracy: { rankingScore: Prisma.SortOrder.desc } } },
            { createdAt: Prisma.SortOrder.desc },
            { id: Prisma.SortOrder.desc },
          ],
          where: {
            createdAt: { gte: since },
            OR: [
              { message: { channel: { readPermission: Permissions.EVERYONE } } },
              { profileId: { gte: 0 } },
            ],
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
    resolve();
  });

export default handler;