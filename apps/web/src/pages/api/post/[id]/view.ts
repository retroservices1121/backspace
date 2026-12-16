// Impression counter. Increments Post.viewCount by 1 unless the
// requester is the author (X excludes self-views from the displayed
// count). Client is expected to dedupe per page-load; the server
// just trusts and increments. Only posts the caller can see count.

import { sendJson } from '@src/lib/sendJson';
import prisma from '@src/api2/prisma';
import { findEngageablePost, getCallerId, parseBigIntId } from '@src/api2/access';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .post(async (req, res) => {
    const postId = parseBigIntId(req.query.id);
    if (postId === null) return res.status(400).end();
    const userId = await getCallerId(req.authId);
    const post = await findEngageablePost(postId, userId, req.authId, {
      authorId: true,
      viewCount: true,
    });
    if (!post) return res.status(404).end();
    if (userId !== null && post.authorId === userId) {
      // Author view — don't increment, just echo the current count.
      return sendJson(res, { viewCount: post.viewCount ?? 0 });
    }
    const updated = await prisma.post.update({
      where: { id: postId },
      data: { viewCount: { increment: 1 } },
      select: { viewCount: true },
    });
    sendJson(res, { viewCount: updated.viewCount });
  });

export default handler;
