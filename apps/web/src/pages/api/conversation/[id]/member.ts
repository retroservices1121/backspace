// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { getCallerId, isConversationMember, parseBigIntId } from '@src/api2/access';
import { joinConversation } from '@src/api2/conversation';
import prisma from '@src/api2/prisma';
import { sendJson } from '@src/lib/sendJson';
import HttpStatus from 'http-status-codes';

import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';


const handler = createHandler();
handler.use(requireAuthMiddleware);

// PUT    /conversation/:id/member   Add a user (by username) to the conversation.
// Only existing members may add people. Clients that picked a specific account may also send its
// `userId`: the user is then connected by id, and only if that account still has `username`
// (usernames are mutable, so a reassigned one must not grant someone else the history).
handler.put(async (req, res) => {
  const convoId = parseBigIntId(req.query.id);
  if (convoId === null) return res.status(HttpStatus.BAD_REQUEST).end('invalid id');
  const body = req.body as { username?: unknown; userId?: unknown } | undefined;
  const username = body?.username;
  if (typeof username !== 'string' || username.length === 0) {
    return res.status(HttpStatus.BAD_REQUEST).end('username is required');
  }
  const userId = body?.userId === undefined ? undefined : parseBigIntId(body.userId);
  if (userId === null) return res.status(HttpStatus.BAD_REQUEST).end('invalid userId');
  const meId = await getCallerId(req.authId);
  if (meId === null || !(await isConversationMember(convoId, meId))) {
    return res.status(HttpStatus.NOT_FOUND).end();
  }

  if (userId !== undefined) {
    const target = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
    if (!target || target.username !== username) {
      return res.status(HttpStatus.CONFLICT).json({ err: 'That user has changed their username' });
    }
  }

  // joinConversation swallows errors and resolves undefined (e.g. unknown username).
  const convo = await joinConversation(convoId, userId === undefined ? { username } : { id: userId });
  if (convo) {
    return sendJson(res.status(HttpStatus.OK), convo);
  } else {
    return res.status(HttpStatus.NOT_FOUND).json({ err: 'User or conversation not found' });
  }
});


// PATCH  /conversation/:id   Update conversation
handler.patch(async (req, res) => {
  res.send('Not implemented');
  throw new Error('Not Implemented yet');
});

// DELETE  /conversation/:id   Leave conversation (delete if all have left)
handler.delete(async (req, res) => {
  res.send('Not implemented');
  throw new Error('Not Implemented yet');
});

export default handler;
