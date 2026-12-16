// Copyright 2022 NewSocial Inc. - All Rights Reserved
// Unauthorized copying of this file, via any medium is strictly prohibited
// Proprietary and confidential
// Author(s): See Git History

import { Prisma } from '@prisma/client';

import prisma from '@src/api2/prisma';
import { CREATE_ROOM_ROLES, callerCommunityRole, canAssignRoomInput, parseBigIntParam, parseRoomInput } from '@src/api2/roomAdmin';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { sendJson } from '@src/lib/sendJson';
import HttpStatus from 'http-status-codes';
const handler = createHandler();

/** Shape web sends; the server only reads communityId plus whitelisted room fields (see parseRoomInput). */
export type ChannelCreateRequest = {
  communityId: bigint | string | number,
  channel: Prisma.ChannelCreateInput
};

handler
  .use(requireAuthMiddleware) // must be signed in
  .post(async (req, res) => {
    const body = (req.body ?? {}) as Partial<ChannelCreateRequest>;
    const communityId = parseBigIntParam(body.communityId);
    const input = parseRoomInput(body.channel);
    if (communityId === null || !input?.type) return res.status(HttpStatus.BAD_REQUEST).end();
    const type = input.type;
    // Role comes from the database (owner via ownerId, else membership), never from the client.
    const role = await callerCommunityRole(req.authId as string, communityId);
    if (!role || !CREATE_ROOM_ROLES.has(role) || !canAssignRoomInput(role, input)) return res.status(HttpStatus.FORBIDDEN).end();
    const channel = await prisma.channel.create({
      data: { ...input, type, community: { connect: { id: communityId } } },
    });
    return sendJson(res, channel);
  });

export default handler;
