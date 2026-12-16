// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import prisma from '@src/api2/prisma';
import { sendJson } from '@src/lib/sendJson';
import { authorizedCommunityMediaId } from '@src/api2/communityMedia';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import HttpStatus from 'http-status-codes';
const handler = createHandler();

handler
  .use(requireAuthMiddleware) // must be signed in
  // Public preview for deep links. Rooms and member records stay in /communities.
  .get(async (req, res) => {
    const uuid = req.query.id;
    if (typeof uuid !== 'string') return res.status(HttpStatus.BAD_REQUEST).end();
    const community = await prisma.community.findFirst({
      where: { uuid, allowJoin: true, archivedAt: null },
      select: {
        id: true, uuid: true, name: true, description: true, avatar: true, banner: true,
        _count: { select: { members: true } },
      },
    });
    if (!community) return res.status(HttpStatus.NOT_FOUND).end();
    const { _count: counts, ...preview } = community;
    return res.json({ ...preview, id: preview.id.toString(), memberCount: counts.members });
  })
  .put(async (req, res) => {
    const id = await authorizedCommunityMediaId(req.authId, req.query.id);
    if (id === null) return res.status(HttpStatus.FORBIDDEN).end();

    const { name, description, allowJoin } = req.body ?? {};
    if ((name !== undefined && (typeof name !== 'string' || !name.trim() || name.length > 250)) ||
      (description !== undefined && description !== null && typeof description !== 'string') ||
      (allowJoin !== undefined && typeof allowJoin !== 'boolean')) {
      return res.status(HttpStatus.BAD_REQUEST).end();
    }
    const community = await prisma.community.update({
      where: { id },
      data: { name, description, allowJoin },
    });
    return sendJson(res, community);
  });

export default handler;
