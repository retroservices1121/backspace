import { Prisma } from '@prisma/client';
import { hasPermission } from '../lib/role';
import prisma from './prisma';

export const displayUser = {
  select: { id: true, uuid: true, name: true, username: true, verified: true, avatar: true },
} as const;

export const messageInclude = {
  author: displayUser,
} as const;

export async function accessibleChannel(authId: string, where: Prisma.ChannelWhereUniqueInput, write = false) {
  if (!authId) return null;
  const channel = await prisma.channel.findUnique({
    where,
    select: {
      id: true, uuid: true, communityId: true, type: true, readPermission: true, writePermission: true,
      community: { select: {
        members: { where: { user: { authId } }, select: { role: true } },
      } },
    },
  });
  const role = channel?.community.members[0]?.role;
  if (!channel || !role || role === 'BLOCKED' || !hasPermission(role, channel.readPermission)) return null;
  if (write && (!hasPermission(role, channel.writePermission) ||
    !['CHAT', 'DISCUSSION', 'LIVESTREAM'].includes(channel.type))) return null;
  return channel;
}
