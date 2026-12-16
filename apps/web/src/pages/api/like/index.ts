// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History


import { sendJson } from '@src/lib/sendJson';
import prisma from '@src/api2/prisma';
import { readablePost } from '@src/lib/postAccess';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export type LikeBody = {
  postId: bigint,
  like: boolean,
};

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const like = await prisma.postLike.findFirst({
      where: { user: { authId: req.authId }, postId: BigInt(req.query.postId as string) },
    });
    sendJson(res, like);
  })
  .put(async (req, res) => {
    const { authId } = req;
    const body: LikeBody = req.body;
    const postId = BigInt(body.postId);
    const me = await prisma.user.findUnique({ where: { authId }, select: { id: true } });
    if (!me) return res.status(401).end();
    if (!body.like) {
      await prisma.postLike.deleteMany({ where: { userId: me.id, postId } });
      return res.end('deleted');
    }
    const post = await prisma.post.findFirst({
      where: { id: postId, AND: readablePost(authId) },
      select: { authorId: true },
    });
    if (!post) return res.status(404).end();
    const like = await prisma.postLike.create({
      data: { postId, userId: me.id, postOwnerId: post.authorId },
    });
    return sendJson(res, like);
  });

export default handler;
