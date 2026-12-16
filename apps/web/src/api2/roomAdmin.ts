import { ChannelType, Permissions } from '@prisma/client';

import prisma from '@src/api2/prisma';

/** Roles that may create rooms (web ChannelBar: owner; server also allowed admins). */
export const CREATE_ROOM_ROLES: ReadonlySet<string> = new Set(['OWNER', 'ADMIN']);
/** Roles that may edit an existing room (web ChannelItem shows edit from moderator up). */
export const EDIT_ROOM_ROLES: ReadonlySet<string> = new Set(['OWNER', 'ADMIN', 'MODERATOR']);

const ASSIGNABLE_PERMISSIONS: ReadonlySet<string> = new Set(['EVERYONE', 'MEMBER', 'SUBSCRIBER', 'MODERATOR', 'ADMIN']);

export type RoomInput = {
  name: string;
  description: string;
  type: ChannelType;
  readPermission: Permissions;
  writePermission: Permissions;
  hidden?: boolean;
};

export function parseBigIntParam(value: unknown): bigint | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw === 'bigint') return raw;
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return BigInt(raw);
  if (typeof raw !== 'string' || !/^\d{1,19}$/.test(raw)) return null;
  return BigInt(raw);
}

/** Whitelists and validates the room fields a client may set; never the community or ids. */
export function parseRoomInput(channel: unknown): RoomInput | null {
  if (!channel || typeof channel !== 'object') return null;
  const c = channel as Record<string, unknown>;
  const name = typeof c.name === 'string' ? c.name.trim() : '';
  if (!name || name.length > 100) return null;
  const description = typeof c.description === 'string' ? c.description.slice(0, 1000) : '';
  const type = typeof c.type === 'string' && Object.prototype.hasOwnProperty.call(ChannelType, c.type) ? (c.type as ChannelType) : null;
  const read = typeof c.readPermission === 'string' && ASSIGNABLE_PERMISSIONS.has(c.readPermission) ? (c.readPermission as Permissions) : null;
  const write = typeof c.writePermission === 'string' && ASSIGNABLE_PERMISSIONS.has(c.writePermission) ? (c.writePermission as Permissions) : null;
  if (!type || !read || !write) return null;
  const input: RoomInput = { name, description, type, readPermission: read, writePermission: write };
  if (typeof c.hidden === 'boolean') input.hidden = c.hidden;
  return input;
}

/** The caller's effective role in a (non-archived) community: OWNER from ownerId, else their membership role. */
export async function callerCommunityRole(authId: string, communityId: bigint): Promise<string | null> {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } });
  if (!user) return null;
  const community = await prisma.community.findFirst({
    where: { id: communityId, archivedAt: null },
    select: { ownerId: true, members: { where: { userId: user.id }, select: { role: true }, take: 1 } },
  });
  if (!community) return null;
  if (community.ownerId === user.id) return 'OWNER';
  return community.members[0]?.role ?? null;
}
