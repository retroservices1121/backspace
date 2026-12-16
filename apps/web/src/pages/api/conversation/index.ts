// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { getCallerId } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { publicUserSelect } from '@src/api2/publicSelects';
import { sendJson } from '@src/lib/sendJson';
import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';

type ConversationWithLatest = { createdAt: Date, messages: { createdAt: Date }[] };

/** Latest activity: the newest message, else when the conversation was created. */
const lastActivity = (c: ConversationWithLatest): number =>
  (c.messages[0]?.createdAt ?? c.createdAt).getTime();

const handler = createHandler();
handler.use(requireAuthMiddleware);

// GET    /conversation/      All of the caller's conversations (members + latest message),
//                             most recently active first. Not capped: an old thread that gets a
//                             new DM must still show up in the inbox.
// Identity comes from req.authId only. Members carry public profile fields
// only (no authId / wallets), unlike user/self's conversations include.
handler.get(async (req, res) => {
  const meId = await getCallerId(req.authId);
  if (meId === null) return sendJson(res.status(200), []);

  const conversations = await prisma.conversation.findMany({
    where: { members: { some: { id: meId } } },
    include: {
      members: { select: publicUserSelect },
      // Media too, so attachment-only latest messages preview as "Photo"/"Video", not a blank message.
      messages: { orderBy: { createdAt: 'desc' }, take: 1, include: { media: true } },
    },
  });
  conversations.sort((a, b) => lastActivity(b) - lastActivity(a));
  return sendJson(res.status(200), conversations);
});


// POST   /conversation/      Create conversation
handler.post(async (req, res) => {
  const authId = req.authId;
  const convo = await prisma.conversation.create({
    data: { members: { connect: { authId } } },
  });

  return sendJson(res.status(200), convo);
});

export default handler;
