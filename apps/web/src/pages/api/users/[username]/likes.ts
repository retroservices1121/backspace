// GET /api/users/[username]/likes
// Posts this user has liked, ordered by like recency. Returns Post[]
// (same shape as /posts) so MediaPost renders identically.

import prisma from '@src/api2/prisma';
import { Prisma } from '@prisma/client';
import createHandler from '@src/lib/nextconnect';
import { publicPostInclude, redactPostsAccuracy } from '@src/api2/publicSelects';
import { getCallerId, visiblePostWhere } from '@src/api2/access';

const handler = createHandler();

handler.get(async (req, res) => {
  const username = req.query.username as string;
  if (!username) return res.status(400).end('username required');

  const user = await prisma.user.findUnique({
    where: { username },
    select: { id: true },
  });
  if (!user) return res.status(404).end();

  // Newest likes first. Join through PostLike → Post.
  // Only liked posts the *viewer* may see (gated channel posts stay hidden).
  const visible = await visiblePostWhere(await getCallerId(req.authId));
  const likes = await prisma.postLike.findMany({
    where: { userId: user.id, post: visible },
    orderBy: { createdAt: Prisma.SortOrder.desc },
    take: 50,
    select: {
      post: {
        include: {
          ...publicPostInclude,
          likes:     { where: { user: { authId: req.authId ?? '__none__' } } },
          reposts:   { where: { user: { authId: req.authId ?? '__none__' } } },
          bookmarks: { where: { user: { authId: req.authId ?? '__none__' } } },
        },
      },
    },
  });
  res.json(redactPostsAccuracy(likes.map((l) => l.post).filter(Boolean)));
});

export default handler;
