import { ChannelType, Permissions } from '@prisma/client';
import { parseBigIntId } from '@src/api2/access';
import prisma from '@src/api2/prisma';
import { hasPermission } from '@src/lib/role';

/** Roles that may create rooms (web ChannelBar: owner; server also allowed admins). */
export const CREATE_ROOM_ROLES: ReadonlySet<string> = new Set(['OWNER', 'ADMIN']);
/** Roles that may edit an existing room (web ChannelItem shows edit from moderator up). */
export const EDIT_ROOM_ROLES: ReadonlySet<string> = new Set(['OWNER', 'ADMIN', 'MODERATOR']);

const ASSIGNABLE_PERMISSIONS: ReadonlySet<string> = new Set(['EVERYONE', 'MEMBER', 'SUBSCRIBER', 'MODERATOR', 'ADMIN', 'OWNER']);

export type RoomInput = {
  name: string;
  description: string;
  type?: ChannelType;
  readPermission: Permissions;
  writePermission: Permissions;
  hidden?: boolean;
};

export type ExistingRoom = { readPermission: Permissions; writePermission: Permissions; hidden: boolean | null };

/** Route/body id as a BigInt within PostgreSQL's signed bigint range; null when malformed or oversized. */
export function parseBigIntParam(value: unknown): bigint | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw === 'bigint') return parseBigIntId(raw.toString());
  return parseBigIntId(raw);
}

/**
 * Whitelists and validates the room fields a client may set; never the community or ids.
 * `type` is required to create a room; on edit it may be omitted (the room keeps its type).
 */
export function parseRoomInput(channel: unknown, requireType = true): RoomInput | null {
  if (!channel || typeof channel !== 'object') return null;
  const c = channel as Record<string, unknown>;
  const name = typeof c.name === 'string' ? c.name.trim() : '';
  if (!name || name.length > 100) return null;
  const description = typeof c.description === 'string' ? c.description.slice(0, 1000) : '';
  const type = typeof c.type === 'string' && Object.prototype.hasOwnProperty.call(ChannelType, c.type) ? (c.type as ChannelType) : null;
  if (c.type !== undefined && !type) return null;
  if (requireType && !type) return null;
  const read = typeof c.readPermission === 'string' && ASSIGNABLE_PERMISSIONS.has(c.readPermission) ? (c.readPermission as Permissions) : null;
  const write = typeof c.writePermission === 'string' && ASSIGNABLE_PERMISSIONS.has(c.writePermission) ? (c.writePermission as Permissions) : null;
  if (!read || !write) return null;
  const input: RoomInput = { name, description, readPermission: read, writePermission: write };
  if (type) input.type = type;
  if (typeof c.hidden === 'boolean') input.hidden = c.hidden;
  return input;
}

/** A caller may only grant room permissions up to their own role (only the owner sets owner-only). */
export function canAssignRoomInput(role: Permissions, input: RoomInput): boolean {
  if (!hasPermission(role, input.readPermission) || !hasPermission(role, input.writePermission)) return false;
  // Hidden rooms are admin-managed (native canEditRoom); moderators cannot hide or unhide rooms.
  return input.hidden === undefined || hasPermission(role, Permissions.ADMIN);
}

/**
 * Room-level edit rule, checked against the stored room: the caller needs an edit role, must rank at
 * least the room's current read and write permissions (so a moderator can neither see nor reopen an
 * admin/owner-only room), and hidden rooms need ADMIN.
 */
export function canEditExistingRoom(role: Permissions, room: ExistingRoom): boolean {
  if (!EDIT_ROOM_ROLES.has(role)) return false;
  if (room.hidden && !hasPermission(role, Permissions.ADMIN)) return false;
  return hasPermission(role, room.readPermission) && hasPermission(role, room.writePermission);
}

/**
 * The caller's effective role in a (non-archived) community. Only Community.ownerId proves ownership
 * (as api2/access getChannelAccess): a legacy OWNER membership row without a matching ownerId grants nothing.
 */
export async function callerCommunityRole(authId: string, communityId: bigint): Promise<Permissions | null> {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } });
  if (!user) return null;
  const community = await prisma.community.findFirst({
    where: { id: communityId, archivedAt: null },
    select: { ownerId: true, members: { where: { userId: user.id }, select: { role: true }, take: 1 } },
  });
  if (!community) return null;
  if (community.ownerId === user.id) return Permissions.OWNER;
  const role = community.members[0]?.role ?? null;
  return role === Permissions.OWNER ? null : role;
}
