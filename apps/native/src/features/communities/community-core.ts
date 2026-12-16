/**
 * Pure community/channel rules shared by the community screens. No React, Expo or api-client imports, so
 * `node --test` can run it from the CommonJS test build (tsconfig.test.json). Structural types below
 * match the api-client schemas (`Community`, `Channel`, `ChannelMessage`).
 */

/** Prisma `Permissions`, lowest to highest (apps/web/src/lib/role.ts orders roles by enum position). */
export const PERMISSIONS = ['BLOCKED', 'EVERYONE', 'MEMBER', 'SUBSCRIBER', 'MODERATOR', 'ADMIN', 'OWNER'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Power of a role; `NONE` is the database spelling of EVERYONE. Unknown roles are -1. */
export function permissionPower(role: string | null | undefined): number {
  if (!role) return -1;
  const normalized = role === 'NONE' ? 'EVERYONE' : role;
  return (PERMISSIONS as readonly string[]).indexOf(normalized);
}

/** Same rule as web `hasPermission(user, required)`. An unknown required role fails closed. */
export function hasPermission(role: string | null | undefined, required: string | null | undefined): boolean {
  const need = permissionPower(required);
  if (need < 0) return false;
  return permissionPower(role) >= need;
}

/** "SUBSCRIBER" → "Subscriber" (web capitalizes the enum for display). */
export function permissionLabel(role: string | null | undefined): string {
  if (!role) return 'Member';
  const name = role === 'NONE' ? 'EVERYONE' : role;
  return name.charAt(0).toUpperCase() + name.slice(1).toLowerCase();
}

export interface Identity { id?: string | null; uuid?: string | null }
export interface MemberLike { role: string; userId?: string; user?: { id?: string; uuid?: string } | null }

/** True when a member row belongs to `me` (matched by uuid, then numeric id). */
export function isMe(member: MemberLike, me: Identity | null | undefined): boolean {
  if (!me) return false;
  if (me.uuid && member.user?.uuid) return member.user.uuid === me.uuid;
  if (me.id) return member.userId === me.id || member.user?.id === me.id;
  return false;
}

/** The caller's role in a community, or EVERYONE when they are not a member (web `selectRole`). */
export function roleFor(members: readonly MemberLike[] | undefined, me: Identity | null | undefined): string {
  return members?.find((member) => isMe(member, me))?.role ?? 'EVERYONE';
}

export interface CommunityLike { uuid: string; ownerId?: string; archivedAt?: string | null; members?: readonly MemberLike[] }

/**
 * Community.ownerId is authoritative for ownership, as on the server (api2/access `getChannelAccess`): an
 * owner may have no membership row, and a legacy OWNER membership without a matching ownerId grants
 * nothing. Membership roles only decide when ownerId (or the caller's id) is unknown.
 */
export function ownsCommunity(community: CommunityLike, me: Identity | null | undefined): boolean {
  if (me?.id && community.ownerId) return community.ownerId === me.id;
  return roleFor(community.members, me) === 'OWNER';
}

/** The caller's effective role (server `getChannelAccess`): OWNER for the owner, EVERYONE for non-members. */
export function communityRole(community: CommunityLike, me: Identity | null | undefined): string {
  if (ownsCommunity(community, me)) return 'OWNER';
  const role = roleFor(community.members, me);
  return role === 'OWNER' ? 'EVERYONE' : role;
}

/**
 * Owner, or any membership row (they can be left). A ban is a row too; a legacy OWNER row is a row the
 * server lets the caller leave, though it grants no access (see `communityRole`).
 */
export function isMemberOf(community: CommunityLike, me: Identity | null | undefined): boolean {
  return ownsCommunity(community, me) || Boolean(community.members?.some((member) => isMe(member, me)));
}

/** The community the caller owns (one per account), used to recover from POST /community 409. */
export function findOwnedCommunity<T extends CommunityLike>(communities: readonly T[] | undefined, me: Identity | null | undefined): T | undefined {
  return communities?.find((community) => community.archivedAt == null && ownsCommunity(community, me));
}

export interface ChannelLike { uuid: string; name: string; hidden?: boolean; type?: string; readPermission: string; writePermission?: string }

/**
 * Rooms in display order: `channelOrder` first (as web), then any channel missing from it by name. Hidden
 * channels are only listed for admins and owners.
 */
export function sortChannels<T extends ChannelLike>(channels: readonly T[] | undefined, order: readonly string[] | null | undefined, role: string): T[] {
  const visible = (channels ?? []).filter((channel) => !channel.hidden || hasPermission(role, 'ADMIN'));
  const byUuid = new Map(visible.map((channel) => [channel.uuid, channel]));
  const sorted: T[] = [];
  for (const uuid of order ?? []) {
    const channel = byUuid.get(uuid);
    if (channel) { sorted.push(channel); byUuid.delete(uuid); }
  }
  const rest = [...byUuid.values()].sort((a, b) => a.name.localeCompare(b.name));
  return [...sorted, ...rest];
}

/** Channel types whose room accepts chat messages (web `ChannelTypeProperties[type].allowMessages`). */
const MESSAGE_TYPES = new Set(['CHAT', 'DISCUSSION', 'LIVESTREAM']);

export type ChannelAccess =
  | { canRead: false; canWrite: false; locked: 'subscriber' | 'rank'; title: string; message: string }
  | { canRead: true; canWrite: boolean; locked: null; title: string | null; message: string | null };

/**
 * What the caller may do in a room. Rooms that need a paid tier (SUBSCRIBER) are "not available in the app":
 * the notice never offers a purchase or an external payment link (App Store guideline 3.1.1).
 */
export function channelAccess(channel: ChannelLike, role: string): ChannelAccess {
  if (role === 'BLOCKED' || !hasPermission(role, channel.readPermission)) {
    if (channel.readPermission === 'SUBSCRIBER') {
      return { canRead: false, canWrite: false, locked: 'subscriber', title: 'Not available in the app', message: 'This room is only open to community subscribers. Subscriptions are not available in the app.' };
    }
    return { canRead: false, canWrite: false, locked: 'rank', title: 'Room locked', message: `You need to be a community rank “${permissionLabel(channel.readPermission)}” or higher to view this room.` };
  }
  if (channel.type && !MESSAGE_TYPES.has(channel.type)) {
    return { canRead: true, canWrite: false, locked: null, title: 'Posts only', message: 'This room is for posts, so it has no chat.' };
  }
  const write = channel.writePermission ?? 'MEMBER';
  if (!hasPermission(role, write)) {
    const message = write === 'SUBSCRIBER'
      ? 'Only community subscribers can post in this room. Subscriptions are not available in the app.'
      : permissionPower(role) < permissionPower('MEMBER') && permissionPower(write) <= permissionPower('MEMBER')
        ? 'Join this community to post in this room.'
        : `You need to be a community rank “${permissionLabel(write)}” or higher to post in this room.`;
    return { canRead: true, canWrite: false, locked: null, title: 'Read only', message };
  }
  return { canRead: true, canWrite: true, locked: null, title: null, message: null };
}

/** Ably topic for a community channel (web `buildChannelTopic`). The publisher uses event `message`. */
export function channelTopic(channelUuid: string): string {
  return `channel[${channelUuid}]`;
}

export const CHANNEL_MESSAGE_EVENT = 'message';

// --- Message cache (TanStack infinite query pages, each newest first) ---------------------------------

export interface MessageLike { id: string; uuid: string; createdAt: string }

function compareNewestFirst(a: MessageLike, b: MessageLike): number {
  const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt);
  if (byTime && Number.isFinite(byTime)) return byTime;
  // Same timestamp (or unparsable): larger BigInt id is newer.
  if (a.id.length !== b.id.length) return b.id.length - a.id.length;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/** All loaded messages, newest first, without duplicates (pages can overlap after realtime inserts). */
export function flattenMessages<T extends MessageLike>(pages: readonly (readonly T[])[] | undefined): T[] {
  const seen = new Set<string>();
  const all: T[] = [];
  for (const page of pages ?? []) {
    for (const message of page) {
      if (seen.has(message.uuid)) continue;
      seen.add(message.uuid);
      all.push(message);
    }
  }
  return all.sort(compareNewestFirst);
}

/**
 * Cursor for the next (older) page: the id of the oldest message in the last page, or undefined when that
 * page was short (no more history).
 */
export function nextLastId<T extends MessageLike>(lastPage: readonly T[], pageSize: number): string | undefined {
  if (lastPage.length < pageSize) return undefined;
  return [...lastPage].sort(compareNewestFirst)[lastPage.length - 1]?.id;
}

/** Adds (or replaces, by uuid) messages in the newest page. Returns the same array when nothing changed. */
export function upsertMessages<T extends MessageLike>(pages: readonly T[][], incoming: readonly T[]): T[][] {
  if (!incoming.length) return pages as T[][];
  const byUuid = new Map(incoming.map((message) => [message.uuid, message]));
  let changed = false;
  const next = pages.map((page) => page.map((message) => {
    const update = byUuid.get(message.uuid);
    if (!update) return message;
    byUuid.delete(message.uuid);
    if (update !== message) changed = true;
    return update;
  }));
  const fresh = [...byUuid.values()];
  if (fresh.length) {
    changed = true;
    if (next.length === 0) next.push([]);
    next[0] = [...fresh, ...next[0]].sort(compareNewestFirst);
  }
  return changed ? next : (pages as T[][]);
}

export interface MessagePage<T> {
  messages: T[];
  hasMore: boolean;
}

/** Prisma needs a surviving cursor row. Local changes affect the cursor, never the server's page boundary. */
export function nextMessageCursor<T extends MessageLike>(page: MessagePage<T>): string | undefined {
  return page.hasMore ? nextLastId(page.messages, 1) : undefined;
}

/** Most pages fetched to bridge a realtime gap before the cached history is dropped instead. */
export const CATCH_UP_MAX_PAGES = 5;

/**
 * Newest messages, fetched page by page (newest first) until they reach a message already cached or the
 * start of history. `connected: false` means the result cannot be merged into the cache: either the cap
 * was hit and a gap remains, or nothing was cached. Replace the cache with `messages` (keeping `hasMore`
 * as the history cursor) instead of merging, so the list never shows history with missing messages in
 * between and an empty room that refills keeps paging back.
 */
export async function fetchUntilCached<T extends MessageLike>(
  fetchPage: (lastId?: string) => Promise<T[]>, cachedUuids: ReadonlySet<string>, pageSize: number, maxPages = CATCH_UP_MAX_PAGES,
): Promise<{ messages: T[]; connected: boolean; hasMore: boolean }> {
  const messages: T[] = [];
  let lastId: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const batch = await fetchPage(lastId);
    messages.push(...batch);
    const full = batch.length >= pageSize;
    if (cachedUuids.size === 0) return { messages, connected: false, hasMore: full };
    if (!full || batch.some((message) => cachedUuids.has(message.uuid))) {
      return { messages, connected: true, hasMore: full };
    }
    lastId = nextLastId(batch, 1);
    if (!lastId) return { messages, connected: true, hasMore: false };
  }
  return { messages, connected: false, hasMore: true };
}

/** True when the message is the chat copy of a community post: it is managed via /post, never chat edit/delete. */
export function isPostMessage(message: { post?: unknown }): boolean {
  return message.post != null;
}

export function removeMessage<T extends MessageLike>(pages: readonly MessagePage<T>[], uuid: string): MessagePage<T>[] {
  return pages.map((page) => ({ ...page, messages: page.messages.filter((message) => message.uuid !== uuid) }));
}

/** True when `message` continues `older` (same author within 5 minutes), so the header can be hidden. */
export function isContinuation(message: MessageLike & { authorId?: string }, older: (MessageLike & { authorId?: string }) | undefined): boolean {
  if (!older || !message.authorId || message.authorId !== older.authorId) return false;
  const gap = Date.parse(message.createdAt) - Date.parse(older.createdAt);
  return Number.isFinite(gap) && gap >= 0 && gap < 5 * 60_000;
}

// --- Text -------------------------------------------------------------------------------------------

interface SlateNode { text?: unknown; children?: unknown }

function inlineText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const { text, children } = node as SlateNode;
  if (typeof text === 'string') return text;
  if (Array.isArray(children)) return children.map(inlineText).join('');
  return '';
}

/** A Slate element (`children` array) or text leaf (`text` string); anything else is not rich text. */
function isSlateNode(node: unknown): boolean {
  if (!node || typeof node !== 'object' || Array.isArray(node)) return false;
  const { text, children } = node as SlateNode;
  return typeof text === 'string' || (Array.isArray(children) && children.every((child) => typeof child === 'string' || isSlateNode(child)));
}

/**
 * Message text is either stringified Slate JSON (what web ChatInput sends) or a legacy plain string
 * (web `RichRender`). Blocks become lines; mentions keep their `@username` text.
 */
export function plainText(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return value;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const blocks = Array.isArray(parsed) ? parsed : [parsed];
    // Plain JSON someone typed (e.g. `{"price":42}`) stays as written.
    if (!blocks.length || !blocks.every(isSlateNode)) return value;
    return blocks.map(inlineText).join('\n');
  } catch {
    return value;
  }
}

/** Plain composer text → the Slate paragraph JSON web ChatInput sends, so both apps render it the same. */
export function toRichText(plain: string): string {
  const lines = plain.replace(/\r\n?/g, '\n').trim().split('\n');
  return JSON.stringify(lines.map((line) => ({ type: 'paragraph', children: [{ text: line }] })));
}

/** Longest message web's RichInput accepts. */
export const MAX_MESSAGE_LENGTH = 12_000;

/** Web `getAcronym`: up to three initials, or the first two letters of a single word. */
export function communityInitials(name: string): string {
  const clean = name.trim();
  if (!clean) return '';
  let acronym = clean.split(/\s+/).map((word) => word.slice(0, 1)).join('').slice(0, 3);
  if (acronym.length === 1) acronym = clean.slice(0, 2);
  return acronym.toUpperCase();
}

export function formatMemberCount(count: number): string {
  const n = Math.max(0, Math.floor(count));
  const label = n === 1 ? 'member' : 'members';
  if (n < 1000) return `${n} ${label}`;
  if (n < 1_000_000) return `${trimZero((n / 1000).toFixed(1))}K ${label}`;
  return `${trimZero((n / 1_000_000).toFixed(1))}M ${label}`;
}

function trimZero(value: string): string { return value.endsWith('.0') ? value.slice(0, -2) : value; }

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "3:07 PM" today, "Yesterday 3:07 PM", "Mar 4, 3:07 PM" this year, else "Mar 4, 2025". Local time. */
export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hours = date.getHours();
  const time = `${hours % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, now)) return time;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(date, yesterday)) return `Yesterday ${time}`;
  const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  if (date.getFullYear() === now.getFullYear()) return `${day}, ${time}`;
  return `${day}, ${date.getFullYear()}`;
}

/** Same limits as POST /community. Returns an error message, or null when the form can be sent. */
export function validateCommunityForm(name: string, description: string, limits = { nameMin: 2, nameMax: 60, descriptionMax: 500 }): string | null {
  const trimmed = name.trim();
  if (trimmed.length < limits.nameMin || trimmed.length > limits.nameMax) return `Name must be ${limits.nameMin}–${limits.nameMax} characters.`;
  if (description.trim().length > limits.descriptionMax) return `Description must be at most ${limits.descriptionMax} characters.`;
  return null;
}

/** Trending communities the caller has not joined yet. */
export function discoverable<T extends { uuid: string }>(trending: readonly T[] | undefined, mine: readonly { uuid: string }[] | undefined): T[] {
  const joined = new Set((mine ?? []).map((community) => community.uuid));
  return (trending ?? []).filter((community) => !joined.has(community.uuid));
}

/** Public read URL for a Media row (web `pathToURL`): R2 → `<origin>/<path>`, URL → path. Legacy hosts → null. */
export function mediaUrl(media: { host: string; path: string } | null | undefined, r2Origin: string | undefined): string | null {
  if (!media?.path) return null;
  if (media.host === 'URL') return /^https:\/\//i.test(media.path) ? media.path : null;
  if (media.host === 'R2' && r2Origin) return `${r2Origin.replace(/\/+$/, '')}/${media.path.replace(/^\/+/, '')}`;
  return null;
}

/** Undo only the failed membership change, preserving other mutations and refreshed rows. */
export function rollbackMembership<T extends { uuid: string; optimistic?: boolean }>(
  current: T[] | undefined, uuid: string, previous: T | undefined, index: number,
): T[] | undefined {
  if (!current) return current;
  if (!previous) return current.filter((item) => item.uuid !== uuid || !item.optimistic);
  if (current.some((item) => item.uuid === uuid)) return current;
  return [...current.slice(0, index), previous, ...current.slice(index)];
}

/** Administrative writes require a known caller and authoritative ownership. */
export function adminRole(community: CommunityLike, me: Identity | null) {
  if (!me?.id || !community.ownerId) return null;
  if (community.ownerId === me.id) return 'OWNER';
  return roleFor(community.members, me) === 'ADMIN' ? 'ADMIN' : null;
}

export interface RoomLike { hidden?: boolean | null; readPermission?: string | null; writePermission?: string | null }

/**
 * Server rule (web api2/roomAdmin `canEditExistingRoom`): moderator or above, ADMIN for hidden rooms, and
 * at least the room's current read and write permissions (a moderator cannot edit an admin-only room).
 */
export function canEditRoom(role: string, room: RoomLike = {}): boolean {
  if (role === 'BLOCKED' || !hasPermission(role, room.hidden ? 'ADMIN' : 'MODERATOR')) return false;
  return (!room.readPermission || hasPermission(role, room.readPermission))
    && (!room.writePermission || hasPermission(role, room.writePermission));
}

/** Room permissions the caller may assign: EVERYONE up to their own role (server `canAssignRoomInput`). */
export function assignableRoomPermissions(role: string): Permission[] {
  return PERMISSIONS.filter(permission => permission !== 'BLOCKED' && hasPermission(role, permission));
}

export function roleOptions(community: CommunityLike, me: Identity | null, target: MemberLike): Permission[] {
  const actor = adminRole(community, me);
  if (!actor || !target.userId || isMe(target, me) || target.userId === community.ownerId || target.role === 'OWNER') return [];
  if (actor !== 'OWNER' && target.role === 'ADMIN') return [];
  return PERMISSIONS.filter(role => role !== 'OWNER' && role !== target.role && (actor === 'OWNER' || role !== 'ADMIN'));
}
