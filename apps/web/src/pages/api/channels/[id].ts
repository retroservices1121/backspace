// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { getCallerId, getChannelAccess, parseBigIntId } from '@src/api2/access';
import { publicMessageInclude } from '@src/api2/publicSelects';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { paginate } from '@src/lib/pagination';
import { Rest } from '@src/types/utilityTypes';

const handler = createHandler();
handler.use(requireAuthMiddleware);

// GET /channels/:id (get channel with all messages)
handler.get(async (req: Rest, res) => {
  // Embedded messages require the same access as GET /messages/:id.
  const id = parseBigIntId(req.query.id);
  if (id === null) return res.status(400).end('invalid channel id');
  const callerId = await getCallerId(req.authId);
  if (callerId === null) return res.status(403).end('forbidden');
  const access = await getChannelAccess({ id }, callerId);
  if (!access) return res.status(404).end('channel not found');
  if (!access.canRead) return res.status(403).end('forbidden');

  const channel = await prisma.channel.findUnique({
    where: { id },
    include: {
      messages: {
        include: publicMessageInclude,
        ...paginate(),
      },
    },
  });

  res.json(channel);
});

export default handler;
