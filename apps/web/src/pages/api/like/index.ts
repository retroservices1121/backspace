// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History


import { sendJson } from '@src/lib/sendJson';
import { canViewPost, getCallerId, parseBigIntId } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { readablePost } from '@src/lib/postAccess';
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
    const id = parseBigIntId(req.query.postId);
    if (id === null) return res.status(400).end();
    const meId = await getCallerId(req.authId);
    if (!(await canViewPost(id, meId))) return res.status(404).end();
    if (meId === null) return sendJson(res, null);
    // Always the caller's own like; a client-sent userId is ignored.
    const like = await prisma.postLike.findUnique({
      where: { userLike: { userId: meId, postId: id } },
    });
    sendJson(res, like);
  })
  .put(async (req, res) => {
    const { authId } = req;
    const body: LikeBody = req.body ?? {};
    const postId = parseBigIntId(body.postId?.toString());
    if (postId === null) return res.status(400).end();
    const meId = await getCallerId(authId);
    if (meId === null) return res.status(404).end('user not found');
    if (!body.like) {
      // Unlike always acts on the caller's own like; body.userId is ignored.
      await prisma.postLike.deleteMany({ where: { userId: meId, postId } });
      return res.end('deleted');
    }
    if (!(await canViewPost(postId, meId))) return res.status(404).end('post not found');
    // postOwner comes from the post itself, not the client-sent authorId.
    const post = await prisma.post.findFirst({
      where: { id: postId, AND: readablePost(authId) },
      select: { authorId: true },
    });
    if (!post) return res.status(404).end('post not found');
    const like = await prisma.postLike.create({
      data: { postId, userId: meId, postOwnerId: post.authorId },
    });
    return sendJson(res, like);
  });

export default handler;
