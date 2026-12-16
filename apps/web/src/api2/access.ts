// Server-side authorization helpers shared by the conversation, channel
// message and realtime-token routes. Identity always comes from the
// verified req.authId; never from ids the client puts in the body.

import { ChannelType, Permissions, Prisma } from '@prisma/client';

import { hasPermission } from 'lib/role';
import { readablePost } from 'lib/postAccess';

import prisma from './prisma';

/** Parse a route/query id into a BigInt; null when malformed. */
export function parseBigIntId(value: unknown): bigint | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  const str = String(value).replace(/^0+(?=\d)/, '');
  if (str.length > 19 || !/^\d+$/.test(str)) return null;
  const id = BigInt(str);
  return id <= BigInt('9223372036854775807') ? id : null; // PostgreSQL bigint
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

const channelAccessSelect = Prisma.validator<Prisma.ChannelSelect>()({
  id: true,
  uuid: true,
  communityId: true,
  type: true,
  readPermission: true,
  writePermission: true,
  community: { select: { ownerId: true } },
});

export type ChannelAccess = {
  channel: { id: bigint; uuid: string; communityId: bigint; type: ChannelType };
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
  // Only Community.ownerId proves ownership, even for legacy OWNER rows.
  const isMember = isOwner || (!!membership && membership.role !== Permissions.OWNER);
  const role: Permissions = isOwner ? Permissions.OWNER : membership?.role ?? Permissions.EVERYONE;
  const blocked = role === Permissions.BLOCKED;

  const canRead = !blocked && isMember && hasPermission(role, channel.readPermission);
  return {
    channel: { id: channel.id, uuid: channel.uuid, communityId: channel.communityId, type: channel.type },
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
  for (const m of memberships) {
    if (m.role !== Permissions.OWNER) roleByCommunity.set(m.communityId, m.role);
  }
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

/**
 * Single post-visibility rule shared by the feed, post detail, profile
 * tabs and comment routes, so a post that shows up anywhere can also be
 * opened (and vice versa). A post is visible to the caller when it is:
 *   - a profile post (profileId set), or
 *   - in a channel with readPermission EVERYONE, unless the caller is
 *     BLOCKED in that community (public community posts are discoverable
 *     without joining, as the Discover feed always intended), or
 *   - in a channel the caller can read (getReadableChannelsForUser).
 * userId null (no User row yet / unauthenticated) gets public posts only.
 * publicPostWhere is the first two branches (the Discover subset).
 */
export function publicPostWhere(userId: bigint | null): Prisma.PostWhereInput[] {
  return [
    { profileId: { not: null } },
    {
      message: {
        channel: { readPermission: Permissions.EVERYONE },
        ...(userId !== null
          ? { community: { members: { none: { userId, role: Permissions.BLOCKED } } } }
          : {}),
      },
    },
  ];
}

/** Full visibility filter (public posts + channels the caller can read). */
export async function visiblePostWhere(userId: bigint | null): Promise<Prisma.PostWhereInput> {
  const visible = publicPostWhere(userId);
  if (userId !== null) {
    const channelIds = (await getReadableChannelsForUser(userId)).map((ch) => ch.id);
    if (channelIds.length > 0) visible.push({ message: { channelId: { in: channelIds } } });
  }
  return { OR: visible };
}

/**
 * Engagement routes (repost, bookmark, view): the post if the caller can see
 * it under both the feed rule (visiblePostWhere) and the post-detail rule
 * (readablePost: archived communities, blocked members), else null.
 */
export async function findEngageablePost<S extends Prisma.PostSelect>(
  postId: bigint,
  userId: bigint | null,
  authId: string,
  select: S,
): Promise<Prisma.PostGetPayload<{ select: S }> | null> {
  const post = await prisma.post.findFirst({
    where: { AND: [{ id: postId }, await visiblePostWhere(userId), readablePost(authId)] },
    select,
  });
  return post as Prisma.PostGetPayload<{ select: S }> | null;
}

/** Whether the caller may see (and so comment on) the given post. */
export async function canViewPost(postId: bigint, userId: bigint | null): Promise<boolean> {
  const count = await prisma.post.count({
    where: { AND: [{ id: postId }, await visiblePostWhere(userId)] },
  });
  return count > 0;
}
