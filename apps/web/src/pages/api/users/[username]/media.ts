// GET /api/users/[username]/media
// Subset of /posts that have at least one Media row attached. Same
// shape as /posts so the UI renders unchanged (just filters down).

import prisma from '@src/api2/prisma';
import { Prisma } from '@prisma/client';
import createHandler from '@src/lib/nextconnect';
import { publicPostInclude, redactPostsAccuracy } from '@src/api2/publicSelects';
import { getCallerId, visiblePostWhere } from '@src/api2/access';

const handler = createHandler();

handler.get(async (req, res) => {
  const username = req.query.username as string;
  if (!username) return res.status(400).end('username required');

  const author = await prisma.user.findUnique({
    where: { username },
    select: { id: true },
  });
  if (!author) return res.status(404).end();

  // Only posts the *viewer* may see (gated channel posts stay hidden).
  const visible = await visiblePostWhere(await getCallerId(req.authId));
  const posts = await prisma.post.findMany({
    where: {
      AND: [{ authorId: author.id, media: { some: {} } }, visible],
    },
    include: {
      ...publicPostInclude,
      likes:     { where: { user: { authId: req.authId ?? '__none__' } } },
      reposts:   { where: { user: { authId: req.authId ?? '__none__' } } },
      bookmarks: { where: { user: { authId: req.authId ?? '__none__' } } },
    },
    orderBy: { createdAt: Prisma.SortOrder.desc },
    take: 50,
  });
  res.json(redactPostsAccuracy(posts));
});

export default handler;
