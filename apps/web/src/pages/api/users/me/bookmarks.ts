// GET /api/users/me/bookmarks
//
// Returns the caller's bookmarked posts, newest bookmark first.
// Mirrors the post payload shape the feed already consumes
// (Post.include shape, public author fields) so the bookmarks page can render <NewPost /> rows
// straight from this response without extra hydration.

import { sendJson } from '@src/lib/sendJson';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import HttpStatus from 'http-status-codes';
import { postInclude, publicPost, readablePost } from '@src/lib/postAccess';
import { visiblePostWhere } from '@src/api2/access';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

const handler = createHandler();
handler.use(requireAuthMiddleware);

handler.get(async (req, res) => {
  const me = await prisma.user.findUnique({
    where: { authId: req.authId },
    select: { id: true },
  });
  if (!me) return res.status(HttpStatus.NOT_FOUND).end();

  const rawLimit = Number(req.query.limit ?? DEFAULT_LIMIT);
  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, Number.isFinite(rawLimit) ? rawLimit : DEFAULT_LIMIT),
  );

  const bookmarks = await prisma.bookmark.findMany({
    // Same visibility rule as the feeds: bookmarking a post id never
    // grants access to a gated channel post the caller can't read.
    where: {
      userId: me.id,
      post: { AND: [await visiblePostWhere(me.id), readablePost(req.authId)] },
    },
    orderBy: { createdAt: 'desc' },
    take: limit,
    include: {
      post: { include: postInclude(req.authId) },
    },
  });

  // Filter out bookmarks whose post was deleted (post.deletedAt set,
  // or the relation came back null because of a cascade gap). The
  // bookmark row may have been kept by FK rules; not the post.
  const posts = bookmarks
    .map((b) => b.post)
    .filter((p): p is NonNullable<typeof p> => !!p);

  return sendJson(res, posts.map(publicPost));
});

export default handler;
