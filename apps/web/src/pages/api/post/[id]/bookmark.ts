// Toggle a bookmark on a post — symmetric to /repost.
//   POST   /api/post/[id]/bookmark   -> create (idempotent via unique)
//   DELETE /api/post/[id]/bookmark   -> remove
// Response shape mirrors the like endpoint: {count, mine}.
// Only posts the caller can see (same rule as feed + post detail) can be
// bookmarked or have their counts read; removing your own bookmark always works.

import { sendJson } from '@src/lib/sendJson';
import prisma from '@src/api2/prisma';
import { findEngageablePost, getCallerId, parseBigIntId } from '@src/api2/access';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

const handler = createHandler();

const respond = async (postId: bigint, userId: bigint, res) => {
  const [count, mine] = await Promise.all([
    prisma.bookmark.count({ where: { postId } }),
    prisma.bookmark.findUnique({
      where: { userBookmark: { postId, userId } },
      select: { id: true },
    }),
  ]);
  sendJson(res, { count, mine: !!mine });
};

handler
  .use(requireAuthMiddleware)
  .post(async (req, res) => {
    const postId = parseBigIntId(req.query.id);
    if (postId === null) return res.status(400).end();
    const userId = await getCallerId(req.authId);
    if (!userId) return res.status(401).end();
    if (!(await findEngageablePost(postId, userId, req.authId, { id: true }))) {
      return res.status(404).end();
    }
    try {
      await prisma.bookmark.create({ data: { postId, userId } });
    } catch (err: any) {
      // P2002 = unique violation; treat as a no-op idempotent retry.
      if (err?.code !== 'P2002') throw err;
    }
    await respond(postId, userId, res);
  })
  .delete(async (req, res) => {
    const postId = parseBigIntId(req.query.id);
    if (postId === null) return res.status(400).end();
    const userId = await getCallerId(req.authId);
    if (!userId) return res.status(401).end();
    await prisma.bookmark.deleteMany({ where: { postId, userId } });
    // Counts are only returned for posts the caller can still see.
    if (!(await findEngageablePost(postId, userId, req.authId, { id: true }))) {
      return res.status(404).end();
    }
    await respond(postId, userId, res);
  });

export default handler;
