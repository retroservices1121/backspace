// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import prisma from '@src/api2/prisma';
import { callerCommunityRole, canAssignRoomInput, canEditExistingRoom, parseBigIntParam, parseRoomInput } from '@src/api2/roomAdmin';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';
import HttpStatus from 'http-status-codes';
const handler = createHandler();

export type { ChannelCreateRequest } from './index';

handler
  .use(requireAuthMiddleware) // must be signed in
  .put(async (req, res) => {
    const id = parseBigIntParam(req.query.id);
    const input = parseRoomInput((req.body ?? {}).channel, false);
    if (id === null || !input) return res.status(HttpStatus.BAD_REQUEST).end();
    // The room's community is taken from the database; a room can never be moved to another community.
    const existing = await prisma.channel.findUnique({
      where: { id },
      select: { communityId: true, readPermission: true, writePermission: true, hidden: true },
    });
    if (!existing) return res.status(HttpStatus.NOT_FOUND).end();
    const role = await callerCommunityRole(req.authId as string, existing.communityId);
    // Room-level check against the stored room, then the new permissions may not exceed the caller's role.
    if (!role || !canEditExistingRoom(role, existing) || !canAssignRoomInput(role, input)) {
      return res.status(HttpStatus.FORBIDDEN).end();
    }
    const channel = await prisma.channel.update({ where: { id }, data: input });
    return sendJson(res, channel);
  });

export default handler;
