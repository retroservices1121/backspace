// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { getCallerId, isConversationMember, parseBigIntId } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { publicConversationInclude } from '@src/api2/publicSelects';
import { buildSubscriptionChannel, SubEvents } from '@src/lib/ably';
import { ablyLite } from '@src/lib/ablyServer';
import { sendJson } from '@src/lib/sendJson';
import HttpStatus from 'http-status-codes';

import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';
import { MESSAGES_PER_FETCH } from 'lib/pagination';
import { SendMessageInput } from 'types/requests/conversation';
import { Rest } from 'types/utilityTypes';


const handler = createHandler();
handler.use(requireAuthMiddleware);

// GET    /conversation/:id?lastId    Get messages
// Members only: non-members (and unknown ids) get 404 so conversation
// ids can't be probed.
handler.get(async (req: Rest<{ id: string, lastId: string }>, res) => {
  const { query: { lastId } } = req;
  const convoId = parseBigIntId(req.query.id);
  if (convoId === null) return res.status(HttpStatus.BAD_REQUEST).end('invalid id');
  if (lastId !== undefined && parseBigIntId(lastId) === null) {
    return res.status(HttpStatus.BAD_REQUEST).end('invalid lastId');
  }
  const meId = await getCallerId(req.authId);
  if (meId === null) return res.status(HttpStatus.NOT_FOUND).end();

  const conversation = await prisma.conversation.findFirst({
    where: { id: convoId, members: { some: { id: meId } } },
    // Members carry public profile fields only (no authId / wallets).
    include: {
      ...publicConversationInclude,
      messages: {
        ...publicConversationInclude.messages,
        // A deleted boundary must still return older messages. IDs auto-increment.
        orderBy: { id: 'desc' },
        take: MESSAGES_PER_FETCH,
        where: lastId ? { id: { lt: BigInt(lastId) } } : undefined,
      },
    },
  });
  if (!conversation) return res.status(HttpStatus.NOT_FOUND).end();

  return sendJson(res, conversation);
});

// POST   /conversation/:id           Send message
// The author is always the caller and the conversation always comes from
// the route; body.authorId / body.convoId (still sent by older web
// builds) are ignored. Caller must be a member.
handler.post(async (req: Rest<{ id: string }, Partial<SendMessageInput>>, res) => {
  const convoId = parseBigIntId(req.query.id);
  if (convoId === null) return res.status(HttpStatus.BAD_REQUEST).end('invalid id');
  const text = req.body?.text;
  if (typeof text !== 'string' || text.trim().length === 0) {
    return res.status(HttpStatus.BAD_REQUEST).end('text is required');
  }
  const meId = await getCallerId(req.authId);
  if (meId === null || !(await isConversationMember(convoId, meId))) {
    return res.status(HttpStatus.NOT_FOUND).end();
  }

  const newMessage = await prisma.directMessage.create({
    data: {
      author: { connect: { id: meId } },
      text,
      conversation: { connect: { id: convoId } },
    },
  });
  // Realtime carries a content-free notice only: subscribe capabilities outlive membership for up to
  // the token TTL, so contents are always read back through the member-checked GET above.
  try {
    const pubsub = ablyLite();
    pubsub.publish(buildSubscriptionChannel(convoId), { id: newMessage.id, conversationId: convoId }, SubEvents.MESSAGE);
  } catch (error) {
    console.error(error);
  }

  return sendJson(res.status(HttpStatus.OK), newMessage);
});


// PATCH  /conversation/:id   Update conversation
handler.patch(async (req, res) => {
  res.send('Not implemented');
  throw new Error('Not Implemented yet');
});

// DELETE /conversation/:id   Leave conversation (delete if all have left).
// DM "delete" semantics: the caller leaves the conversation. If they
// were the last member we tear down the row + its messages so we
// don't leak orphans. Other members keep their copy.
handler.delete(async (req: Rest<{ id: string }>, res) => {
  const me = await prisma.user.findUnique({
    where: { authId: req.authId },
    select: { id: true },
  });
  if (!me) return res.status(HttpStatus.NOT_FOUND).end();

  const convoId = BigInt(req.query.id);
  const convo = await prisma.conversation.findUnique({
    where: { id: convoId },
    select: { id: true, members: { select: { id: true } } },
  });
  if (!convo) return res.status(HttpStatus.NOT_FOUND).end();

  const isMember = convo.members.some((m) => m.id === me.id);
  if (!isMember) return res.status(HttpStatus.FORBIDDEN).end();

  await prisma.conversation.update({
    where: { id: convoId },
    data: { members: { disconnect: { id: me.id } } },
  });

  if (convo.members.length <= 1) {
    await prisma.directMessage.deleteMany({ where: { conversationId: convoId } });
    await prisma.conversation.delete({ where: { id: convoId } });
  }

  return sendJson(res.status(HttpStatus.OK), { id: req.query.id });
});

export default handler;
