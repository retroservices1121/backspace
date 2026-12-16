// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import HttpStatus from 'http-status-codes';

import { getCallerId, isConversationMember, parseBigIntId } from '@src/api2/access';
import { joinConversation } from '@src/api2/conversation';
import { sendJson } from '@src/lib/sendJson';

import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';


const handler = createHandler();
handler.use(requireAuthMiddleware);

// PUT    /conversation/:id/member   Add a user (by username) to the conversation.
// Only existing members may add people.
handler.put(async (req, res) => {
  const convoId = parseBigIntId(req.query.id);
  if (convoId === null) return res.status(HttpStatus.BAD_REQUEST).end('invalid id');
  const username = (req.body as { username?: unknown } | undefined)?.username;
  if (typeof username !== 'string' || username.length === 0) {
    return res.status(HttpStatus.BAD_REQUEST).end('username is required');
  }
  const meId = await getCallerId(req.authId);
  if (meId === null || !(await isConversationMember(convoId, meId))) {
    return res.status(HttpStatus.NOT_FOUND).end();
  }

  // joinConversation swallows errors and resolves undefined (e.g. unknown username).
  const convo = await joinConversation(convoId, { username });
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
