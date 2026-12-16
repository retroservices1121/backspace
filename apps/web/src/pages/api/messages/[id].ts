// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import prisma from 'api2/prisma';
import { buildChannelTopic, SubEvents } from 'lib/ably';
import { ablyLite } from 'lib/ablyServer';
import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';
import { paginate } from 'lib/pagination';
import { accessibleChannel, messageInclude } from 'api2/channelAccess';
import { Edit, Paginate, Remove, Send } from 'types/requests/messages';

const handler = createHandler();

handler.use(requireAuthMiddleware);

// GET /messages/:channelId?lastId= (paginate)
handler.get(async (req: Paginate, res) => {
  const channelId = req.query.id;
  
  if (!/^\d+$/.test(channelId)) return res.status(400).end();
  if (!await accessibleChannel(req.authId, { id: BigInt(channelId) })) return res.status(403).end();

  const lastId = req.query.lastId;

  const messages = await prisma.message.findMany({
    ...paginate(lastId),
    where: { channelId: BigInt(channelId) },
    include: messageInclude,
  });

  return res.json(messages);
});

// POST /messages/:channelId (send message)
handler.post(async (req: Send, res) => {
  const channelId = req.query.id;
  const { text } = req.body;
  if (typeof channelId !== 'string' || typeof text !== 'string' || !text.trim()) return res.status(400).end();
  const channel = await accessibleChannel(req.authId, { uuid: channelId }, true);
  if (!channel) return res.status(403).end();

  const response = await prisma.message.create({
    data: {
      author:    { connect: { authId: req.authId } },
      channel: { connect: { uuid: channelId } },
      community: { connect: { id: channel.communityId } },
      text: text,
    },
    include: messageInclude,
  });

  // Fan out to subscribers of this channel so other members see the
  // message without polling. Failure to publish is non-fatal — the row
  // landed in Postgres, the sender's optimistic insert is correct, and
  // the next paginate will catch listeners back up.
  try {
    ablyLite().publish(buildChannelTopic(channelId), { changed: true }, SubEvents.MESSAGE);
  } catch (err) {
    console.error('Ably publish failed for channel message', err);
  }

  return res.json(response);
});

async function assertMessageAuthor(
  authId: string,
  uuid: string,
  write: boolean,
): Promise<true | { status: number; body: string }> {
  const user = await prisma.user.findUnique({
    where: { authId },
    select: { id: true },
  });
  if (!user) return { status: 404, body: 'user not found' };
  const existing = await prisma.message.findUnique({
    where: { uuid },
    select: { authorId: true, channelId: true },
  });
  if (!existing) return { status: 404, body: 'message not found' };
  if (existing.authorId !== user.id) return { status: 403, body: 'forbidden' };
  if (!await accessibleChannel(authId, { id: existing.channelId }, write)) {
    return { status: 403, body: 'forbidden' };
  }
  return true;
}

// PATCH /messages/:messageId (edit message)
handler.patch(async (req: Edit, res) => {
  const messageId = req.query.id;
  const { text } = req.body;
  if (typeof text !== 'string' || text.trim().length === 0) {
    return res.status(400).end('text is required');
  }

  const ok = await assertMessageAuthor(req.authId, messageId, true);
  if (ok !== true) return res.status(ok.status).end(ok.body);

  const response = await prisma.message.update({
    where: { uuid: messageId },
    data: { text },
    include: messageInclude,
  });

  return res.json(response);
});

// DELETE /messages/:messageId (delete message)
handler.delete(async (req: Remove, res) => {
  const messageId = req.query.id;

  const ok = await assertMessageAuthor(req.authId, messageId, false);
  if (ok !== true) return res.status(ok.status).end(ok.body);

  const response = await prisma.message.delete({
    where: { uuid: messageId },
    include: messageInclude,
  });

  return res.json(response);
});

export default handler;