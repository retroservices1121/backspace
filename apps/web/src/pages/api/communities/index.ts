// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import prisma from 'api2/prisma';
import { createHandler, requireAuthMiddleware } from 'lib/nextconnect';
import { displayUser } from 'api2/publicSelects';

const handler = createHandler();
handler.use(requireAuthMiddleware);

handler.get(async (req, res) => {
  const authId = req.authId;
  const communities = await prisma.community.findMany({
    where: {
      members: {
        some: {
          user: {
            authId,
          },
        },
      },
    },
    include: {
      avatar: true,
      banner: true,
      tiers: true,
      channels: true,
      members: { include: { user: displayUser } },
      owner: displayUser,
    },
  });
  return res.json(communities);
});

export default handler;
