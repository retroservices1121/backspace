// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History


import { sendJson } from '@src/lib/sendJson';
import { Permissions, Prisma } from '@prisma/client';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { FilterOptions } from '@src/store/feedSlice';
import HttpStatus from 'http-status-codes';


import { postInclude, publicPost, readablePost } from '@src/lib/postAccess';

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const { 
      query: { filter },
      authId,
    } = req;
    const user = await prisma.user.findUnique({
      where: { authId },
      select: {
        following: { select: { accountId: true } },
        memberships: { select: { communityId: true } },
      },
    });
    if (!user) return res.status(404).end();

    const visible = readablePost(authId);
    const postFindManyBase = {
      where: visible,
      take: 20,
      include: postInclude(authId),
      orderBy: {
        createdAt: Prisma.SortOrder.desc,
      },
    };

    let posts: Prisma.PostGetPayload<typeof postFindManyBase>[];
    switch (filter) {
      case FilterOptions.DISCOVER:
        posts = await prisma.post.findMany({
          ...postFindManyBase,
          where: {
            AND: visible,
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
        posts = await prisma.post.findMany({
          ...postFindManyBase,
          where: {
            AND: visible,
            authorId: { in: user.following?.map((follow) => follow.accountId) },
          },
        });
        break;
      case FilterOptions.COMMUNITY:
        posts = await prisma.post.findMany({
          ...postFindManyBase,
          where: {
            AND: visible,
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
          ],
          where: {
            AND: visible,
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
        return res.status(HttpStatus.BAD_REQUEST).end();
    }

    sendJson(res, posts.map(publicPost));

  });

export default handler;