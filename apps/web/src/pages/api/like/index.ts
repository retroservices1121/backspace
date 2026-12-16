// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History


import { canViewPost, getCallerId, parseBigIntId } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { Prisma } from '@prisma/client';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export type LikeBody = {
  /** Ignored on PUT (caller comes from the session); kept for older clients. */
  userId?: bigint,
  postId: bigint,
  /** Ignored by the server (derived from the post); kept for older clients. */
  authorId?: bigint,
  like: boolean,
};

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const {
      query: { postId, userId },
    } = req;

    const id = parseBigIntId(postId);
    if (id === null) return res.status(400).end();
    if (!(await canViewPost(id, await getCallerId(req.authId)))) return res.status(404).end();
    const like = await prisma.postLike.findUnique({
      where: {
        userLike: {
          userId: BigInt(userId as string),
          postId: id,
        },
      },
    });
    res.json(like);
  })
  .put(async (req, res) => {
    const { 
      authId,
      body,
    } = req;
    const typedBody : LikeBody = body;
    const postId = parseBigIntId(typedBody.postId);
    if (postId === null) return res.status(400).end();
    const meId = await getCallerId(authId);
    if (meId === null) return res.status(404).end('user not found');
    if (typedBody.like) {
      if (!(await canViewPost(postId, meId))) return res.status(404).end('post not found');
      // postOwner comes from the post itself, not the client-sent authorId.
      const post = await prisma.post.findUnique({
        where: { id: postId },
        select: { authorId: true },
      });
      if (!post) return res.status(404).end('post not found');
      const newLike : Prisma.PostLikeCreateInput = {
        post: {
          connect: {
            id: postId,
          },
        },
        postOwner: {
          connect: {
            id: post.authorId,
          },
        },
        user: {
          connect: {
            authId: authId,
          },
        },
      };
      const like = await prisma.postLike.create({
        data: newLike,
      });
      return res.json(like);
    } else { //Yes, I did put a delete in a put... but I can't put a body on a delete
      // Unlike always acts on the caller's own like; body.userId is ignored.
      await prisma.postLike.deleteMany({
        where: { userId: meId, postId },
      });
      return res.end('deleted');
    }


  });

export default handler;