// Server-side authorization helpers shared by the conversation, channel
// message and realtime-token routes. Identity always comes from the
// verified req.authId; never from ids the client puts in the body.

import { Permissions, Prisma } from '@prisma/client';

import { hasPermission } from 'lib/role';

import prisma from './prisma';

/** Parse a route/query id into a BigInt; null when malformed. */
export function parseBigIntId(value: unknown): bigint | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const str = String(value);
  if (!/^\d+$/.test(str)) return null;
  return BigInt(str);
}

/** Numeric User.id for the authenticated caller, or null if no User row yet. */
export async function getCallerId(authId: string | undefined): Promise<bigint | null> {
  if (!authId) return null;
  const me = await prisma.user.findUnique({ where: { authId }, select: { id: true } });
  return me?.id ?? null;
}

export async function isConversationMember(conversationId: bigint, userId: bigint): Promise<boolean> {
  const count = await prisma.conversation.count({
    where: { id: conversationId, members: { some: { id: userId } } },
  });
  return count > 0;
}

const channelAccessSelect = {
  id: true,
  uuid: true,
  communityId: true,
  readPermission: true,
  writePermission: true,
  community: { select: { ownerId: true } },
} satisfies Prisma.ChannelSelect;

export type ChannelAccess = {
  channel: { id: bigint; uuid: string; communityId: bigint };
  /** Caller's effective role. Non-members are EVERYONE (same as the web UI's selectRole). */
  role: Permissions;
  isMember: boolean;
  canRead: boolean;
  canWrite: boolean;
};

/**
 * Resolve the caller's access to a community channel. Mirrors the web
 * client rules (components/Channel/index.tsx) and additionally requires
 * actual membership (or ownership) of the channel's community:
 *   read  = member && role >= readPermission
 *   write = read && role >= writePermission
 * so EVERYONE channels still need the caller to have joined, and a low
 * writePermission never lets someone post into a channel they can't read.
 */
export async function getChannelAccess(
  where: Prisma.ChannelWhereUniqueInput,
  userId: bigint,
): Promise<ChannelAccess | null> {
  const channel = await prisma.channel.findUnique({ where, select: channelAccessSelect });
  if (!channel) return null;

  const membership = await prisma.member.findUnique({
    where: { membership: { userId, communityId: channel.communityId } },
    select: { role: true },
  });
  const isOwner = channel.community.ownerId === userId;
  const isMember = isOwner || !!membership;
  const role: Permissions = isOwner ? Permissions.OWNER : membership?.role ?? Permissions.EVERYONE;
  const blocked = role === Permissions.BLOCKED;

  const canRead = !blocked && isMember && hasPermission(role, channel.readPermission);
  return {
    channel: { id: channel.id, uuid: channel.uuid, communityId: channel.communityId },
    role,
    isMember,
    canRead,
    canWrite: canRead && hasPermission(role, channel.writePermission),
  };
}

/** Ids of every conversation the user belongs to. */
export async function getConversationIdsForUser(userId: bigint): Promise<bigint[]> {
  const rows = await prisma.conversation.findMany({
    where: { members: { some: { id: userId } } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Channels the user can read in communities they own or belong to. */
export async function getReadableChannelsForUser(
  userId: bigint,
): Promise<{ id: bigint; uuid: string }[]> {
  const [memberships, owned] = await Promise.all([
    prisma.member.findMany({ where: { userId }, select: { communityId: true, role: true } }),
    prisma.community.findMany({ where: { ownerId: userId }, select: { id: true } }),
  ]);
  const roleByCommunity = new Map<bigint, Permissions>();
  for (const m of memberships) roleByCommunity.set(m.communityId, m.role);
  for (const c of owned) roleByCommunity.set(c.id, Permissions.OWNER);
  if (roleByCommunity.size === 0) return [];

  const channels = await prisma.channel.findMany({
    where: { communityId: { in: Array.from(roleByCommunity.keys()) } },
    select: { id: true, uuid: true, communityId: true, readPermission: true },
  });
  return channels
    .filter((ch) => {
      const role = roleByCommunity.get(ch.communityId);
      return !!role && role !== Permissions.BLOCKED && hasPermission(role, ch.readPermission);
    })
    .map((ch) => ({ id: ch.id, uuid: ch.uuid }));
}

/** UUIDs of channels the user can read (see getReadableChannelsForUser). */
export async function getReadableChannelUuidsForUser(userId: bigint): Promise<string[]> {
  return (await getReadableChannelsForUser(userId)).map((ch) => ch.uuid);
}
