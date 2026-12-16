// GET /api/comments?postId=
// Returns all comments on a post with author + per-viewer like state.
//
// The legacy PUT here toggled PostLike (not CommentLike — wrong table)
// and was never called from the client. Removed to keep this route a
// single-responsibility comments list. Comment likes live at
// /api/comment/[id]/like.

import { sendJson } from '@src/lib/sendJson';
import { readablePost } from '@src/lib/postAccess';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { publicCommentInclude } from '@src/api2/publicSelects';
import { canViewPost, getCallerId, parseBigIntId } from '@src/api2/access';

const handler = createHandler();

handler
  .use(requireAuthMiddleware)
  .get(async (req, res) => {
    const postId = parseBigIntId(req.query.postId);
    if (postId === null) return res.status(400).end('invalid postId');
    // Comments on a post the caller can't see are hidden like the post.
    if (!(await canViewPost(postId, await getCallerId(req.authId)))) {
      return res.status(404).end('post not found');
    }
    const comments = await prisma.comment.findMany({
      where: { postId, post: readablePost(req.authId) },
      include: {
        ...publicCommentInclude,
        // Viewer-scoped likes — zero/one-element array meaning "is mine."
        likes: { where: { user: { authId: req.authId } } },
      },
      orderBy: { createdAt: 'asc' },
    });
    sendJson(res, comments);
  });

export default handler;
