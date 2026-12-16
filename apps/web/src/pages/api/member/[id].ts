// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Permissions } from '@prisma/client';
import { getCallerId, parseBigIntId } from 'api2/access';

import prisma from 'api2/prisma';
import createHandler, { requireAuthMiddleware } from 'lib/nextconnect';
import { Join, Leave } from 'types/requests/member';
import { Rest } from 'types/utilityTypes';
const handler = createHandler();
handler.use(requireAuthMiddleware);

// A ban lives on the membership row. Leaving must never erase it.
handler.delete(async (req: Leave, res) => {
  const communityId = parseBigIntId(req.query.id);
  if (communityId === null) return res.status(400).end();
  const userId = await getCallerId(req.authId);
  if (userId === null) return res.status(403).end();
  const membership = { communityId, userId };
  const member = await prisma.member.findUnique({ where: { membership } });
  if (!member || member.role === Permissions.BLOCKED) return res.status(403).end();
  const deleted = await prisma.member.deleteMany({
    where: { ...membership, role: { not: Permissions.BLOCKED } },
  });
  if (!deleted.count) return res.status(403).end();
  res.json(member);
});

handler.post(async (req: Join, res) => {
  const communityId = parseBigIntId(req.query.id);
  if (communityId === null) return res.status(400).end();
  const userId = await getCallerId(req.authId);
  if (userId === null) return res.status(403).end();
  const membership = { communityId, userId };
  const member = await prisma.member.findUnique({ where: { membership } });
  if (member?.role === Permissions.BLOCKED) return res.status(403).end();
  if (member) return res.json(member);

  const community = await prisma.community.findUnique({
    where: { id: communityId },
    select: { allowJoin: true, archivedAt: true },
  });
  if (!community?.allowJoin || community.archivedAt) return res.status(403).end();
  res.json(await prisma.member.create({ data: { ...membership, role: Permissions.MEMBER } }));
});

export type MemberUpdateRequest = {
  userId: bigint,
  communityId: bigint,
  role: Permissions,
};

handler.put(async (req: Rest<string, MemberUpdateRequest>, res) => {
  const communityId = parseBigIntId(req.query.id);
  const userId = parseBigIntId(req.body?.userId);
  const role: Permissions = req.body?.role;
  if (communityId === null || userId === null || !Object.values(Permissions).includes(role)) {
    return res.status(400).end();
  }
  const caller = await getCallerId(req.authId);
  if (caller === null || caller === userId || role === Permissions.OWNER) return res.status(403).end();

  const community = await prisma.community.findUnique({
    where: { id: communityId },
    select: { ownerId: true, members: { where: { userId: caller }, select: { role: true } } },
  });
  if (!community || community.ownerId === userId) return res.status(403).end();
  // Only the owner can grant or change admin roles. Ownership is never delegated here.
  const owner = community.ownerId === caller;
  if (!owner && (community.members[0]?.role !== Permissions.ADMIN || role === Permissions.ADMIN)) {
    return res.status(403).end();
  }
  const membership = { communityId, userId };
  const changed = await prisma.member.updateMany({
    where: {
      ...membership,
      ...(owner ? {} : { role: { notIn: [Permissions.ADMIN, Permissions.OWNER] } }),
    },
    data: { role },
  });
  if (!changed.count) return res.status(403).end();
  res.json(await prisma.member.findUnique({ where: { membership } }));
});

export default handler;
