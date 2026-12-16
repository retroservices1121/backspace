// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { ChannelType } from '@prisma/client';
import { getCallerId, getChannelAccess, parseBigIntId } from 'api2/access';
import prisma from 'api2/prisma';
import { publicMessageInclude } from 'api2/publicSelects';
import { buildChannelTopic, SubEvents } from 'lib/ably';
import { ablyLite } from 'lib/ablyServer';
import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';
import { paginate } from 'lib/pagination';
import { Edit, Paginate, Remove, Send } from 'types/requests/messages';

const handler = createHandler();

// Channel types that hold chat messages (POST/LIBRARY channels take posts only).
const MESSAGE_CHANNEL_TYPES: ChannelType[] = [ChannelType.CHAT, ChannelType.DISCUSSION, ChannelType.LIVESTREAM];
const acceptsMessages = (type: ChannelType) => MESSAGE_CHANNEL_TYPES.includes(type);

handler.use(requireAuthMiddleware);

// GET /messages/:channelId?lastId= (paginate)
// :channelId is the numeric Channel.id here (web passes BigInt(channel.id)).
// Caller needs role >= channel.readPermission (see api2/access.ts).
handler.get(async (req: Paginate, res) => {
  const channelId = parseBigIntId(req.query.id);
  if (channelId === null) return res.status(400).end('invalid channel id');
  const lastId = req.query.lastId;
  if (lastId !== undefined && parseBigIntId(lastId) === null) {
    return res.status(400).end('invalid lastId');
  }

  const meId = await getCallerId(req.authId);
  if (meId === null) return res.status(403).end('forbidden');
  const access = await getChannelAccess({ id: channelId }, meId);
  if (!access) return res.status(404).end('channel not found');
  if (!access.canRead) return res.status(403).end('forbidden');

  const messages = await prisma.message.findMany({
    ...paginate(lastId),
    where: { channelId },
    include: publicMessageInclude,
  });

  return res.json(messages);
});

// POST /messages/:channelUuid (send message)
// :channelUuid is Channel.uuid. The community is derived from the channel;
// body.communityId is ignored. Caller must be a member with
// role >= channel.writePermission.
handler.post(async (req: Send, res) => {
  const channelUuid = req.query.id;
  const { text } = req.body ?? ({} as Send['body']);
  if (typeof channelUuid !== 'string') return res.status(400).end('invalid channel id');
  if (typeof text !== 'string' || text.trim().length === 0) {
    return res.status(400).end('text is required');
  }

  const meId = await getCallerId(req.authId);
  if (meId === null) return res.status(403).end('forbidden');
  const access = await getChannelAccess({ uuid: channelUuid }, meId);
  if (!access) return res.status(404).end('channel not found');
  if (!access.canWrite || !acceptsMessages(access.channel.type)) return res.status(403).end('forbidden');

  const response = await prisma.message.create({
    data: {
      author:    { connect: { id: meId } },
      channel:   { connect: { id: access.channel.id } },
      community: { connect: { id: access.channel.communityId } },
      text: text,
    },
    include: publicMessageInclude,
  });

  // Fan out to subscribers of this channel so other members see the
  // message without polling. Failure to publish is non-fatal — the row
  // landed in Postgres, the sender's optimistic insert is correct, and
  // the next paginate will catch listeners back up.
  try {
    // Signal only: tokens can outlive membership, so message text is only
    // returned by the authorized GET.
    ablyLite().publish(buildChannelTopic(access.channel.uuid), { changed: true }, SubEvents.MESSAGE);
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
    select: { authorId: true, channelId: true, post: { select: { id: true } } },
  });
  if (!existing) return { status: 404, body: 'message not found' };
  if (existing.authorId !== user.id) return { status: 403, body: 'forbidden' };
  // Community posts own a linked Message. Editing or deleting that row through the chat API would
  // desync or detach the post (Post.messageId is set null), so posts are managed via /post only.
  if (existing.post) return { status: 409, body: 'message belongs to a post' };
  const access = await getChannelAccess({ id: existing.channelId }, user.id);
  if (!access?.canRead || (write && (!access.canWrite || !acceptsMessages(access.channel.type)))) {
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
    include: publicMessageInclude,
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
    include: publicMessageInclude,
  });

  return res.json(response);
});

export default handler;