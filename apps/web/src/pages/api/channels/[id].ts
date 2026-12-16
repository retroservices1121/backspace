// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { accessibleChannel, messageInclude } from 'api2/channelAccess';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { paginate } from '@src/lib/pagination';
import { Rest } from '@src/types/utilityTypes';

const handler = createHandler();
handler.use(requireAuthMiddleware);

// GET /channels/:id (get channel with all messages)
handler.get(async (req: Rest, res) => {
  const { id } = req.query;

  if (!/^\d+$/.test(id)) return res.status(400).end();
  if (!await accessibleChannel(req.authId, { id: BigInt(id) })) return res.status(403).end();

  const channel = await prisma.channel.findUnique({
    where: { id: BigInt(id) },
    include: {
      messages: {
        include: messageInclude,
        ...paginate(),
      },
    },
  });

  res.json(channel);
});

export default handler;