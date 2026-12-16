// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Permissions } from '@prisma/client';

import { getCallerId } from 'api2/access';
import prisma from 'api2/prisma';
import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';
import { displayUser } from 'api2/publicSelects';

const handler = createHandler();
handler.use(requireAuthMiddleware);

// Communities the caller belongs to or owns. Community.ownerId is authoritative
// for ownership (an owner may have no membership row). A ban keeps the
// membership row, so blocked callers only get the community itself and their
// own membership: no member directory and no channel metadata.
handler.get(async (req, res) => {
  const userId = await getCallerId(req.authId);
  if (userId === null) return res.json([]);
  const communities = await prisma.community.findMany({
    where: {
      OR: [{ ownerId: userId }, { members: { some: { userId } } }],
    },
    include: {
      avatar: true,
      banner: true,
      tiers: true,
      channels: true,
      members: { include: { user: displayUser } },
      owner: displayUser,
      _count: { select: { members: true } },
    },
  });
  return res.json(
    communities.map(({ _count, ...community }) => {
      const memberCount = _count.members;
      if (community.ownerId === userId) return { ...community, memberCount };
      const own = community.members.filter((m) => m.userId === userId);
      if (own.some((m) => m.role === Permissions.BLOCKED)) {
        return { ...community, memberCount, channels: [], channelOrder: [], members: own };
      }
      return { ...community, memberCount };
    }),
  );
});

export default handler;
