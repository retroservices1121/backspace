/**
 * Pure direct-message (DM) rules shared by the messages screens. No React / React Native imports, so
 * `node --test` can run them (see test/messages-core.test.cjs). Mirrors web components/ConversationList,
 * components/messages/Conversation and store/messageSlice.
 */

export interface DmMediaLike { host: string; path: string }
export interface DmUserLike { id: string; username: string; name?: string | null; avatar?: DmMediaLike | null }
export interface DmMessageLike {
  id: string;
  createdAt: string;
  authorId: string;
  text: string;
  media?: readonly { path: string; fileExtension?: string | null }[] | null;
}
export interface ConversationLike<M extends DmMessageLike = DmMessageLike, U extends DmUserLike = DmUserLike> {
  id: string;
  name?: string | null;
  createdAt?: string;
  members: U[];
  messages?: M[];
}

/** One loaded page of a conversation thread: messages newest first, and whether older ones exist. */
export interface ThreadPage<M extends DmMessageLike = DmMessageLike> { messages: M[]; hasMore: boolean }

// --- Realtime ---------------------------------------------------------------------------------------

/** Event published by POST /conversation/{id} (web `SubEvents.MESSAGE`). */
export const DM_MESSAGE_EVENT = 'message';

/** Ably topic for a conversation (web `buildSubscriptionChannel`). */
export function conversationTopic(conversationId: string): string {
  return `conversation[${conversationId}]`;
}

// --- Ordering ---------------------------------------------------------------------------------------

/** Compares Prisma BigInt ids sent as decimal strings without losing precision. */
export function compareIds(a: string, b: string): number {
  const x = a.replace(/^0+(?=\d)/, '');
  const y = b.replace(/^0+(?=\d)/, '');
  if (x.length !== y.length) return x.length - y.length;
  return x < y ? -1 : x > y ? 1 : 0;
}

function time(iso: string | undefined): number {
  const value = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(value) ? value : 0;
}

/** Sort comparator: newest first (createdAt, then id). */
export function newestFirst(a: DmMessageLike, b: DmMessageLike): number {
  return time(b.createdAt) - time(a.createdAt) || compareIds(b.id, a.id);
}

/** All loaded messages, newest first, without duplicates (pages can overlap after realtime refreshes). */
export function flattenPages<M extends DmMessageLike>(pages: readonly ThreadPage<M>[] | undefined): M[] {
  const byId = new Map<string, M>();
  for (const page of pages ?? []) for (const message of page.messages) if (!byId.has(message.id)) byId.set(message.id, message);
  return [...byId.values()].sort(newestFirst);
}

/**
 * Inserts or replaces messages across loaded pages. A message already on a page is replaced in place
 * (edits); new ones go to the newest page. Never touches `hasMore`, so the history cursor stays put.
 */
export function upsertIntoPages<M extends DmMessageLike, P extends ThreadPage<M>>(pages: readonly P[], incoming: readonly M[]): P[] {
  if (!pages.length) return [];
  const pending = new Map(incoming.map((message) => [message.id, message]));
  const next = pages.map((page) => ({
    ...page,
    messages: page.messages.map((message) => {
      const update = pending.get(message.id);
      if (!update) return message;
      pending.delete(message.id);
      return update;
    }),
  }));
  if (pending.size) next[0] = { ...next[0], messages: [...next[0].messages, ...pending.values()].sort(newestFirst) };
  return next;
}

// --- Refresh (newest pages) -------------------------------------------------------------------------

/** Ids of every loaded message: the snapshot taken before a refresh fetch starts. */
export function loadedIds(pages: readonly ThreadPage[] | undefined): Set<string> {
  const ids = new Set<string>();
  for (const page of pages ?? []) for (const message of page.messages) ids.add(message.id);
  return ids;
}

function extremeId(ids: Iterable<string>, sign: 1 | -1): string | undefined {
  let best: string | undefined;
  for (const id of ids) if (best === undefined || sign * compareIds(id, best) > 0) best = id;
  return best;
}

/** Highest id, or undefined when empty. */
export function maxId(ids: Iterable<string>): string | undefined {
  return extremeId(ids, 1);
}

/** Lowest id, or undefined when empty. */
export function minId(ids: Iterable<string>): string | undefined {
  return extremeId(ids, -1);
}

/** Resume just above a removed page boundary so the first surviving older message is included. */
export function reconcileCursor(ids: ReadonlySet<string>, boundary: string): string | undefined {
  if (ids.has(boundary)) return boundary;
  return minId([...ids].filter((id) => compareIds(id, boundary) > 0));
}

/**
 * After fetching one newest-first refresh page: `complete` when the server has nothing older (the
 * fetched window spans the whole thread), `reached` when the page reaches back to the newest message
 * cached before the fetch (no gap between the window and loaded history), else the `cursor` of the
 * next older page to fetch.
 */
export function refreshStep(page: ThreadPage, snapshotNewestId: string | undefined):
  { complete: true } | { reached: true } | { cursor: string } {
  const cursor = nextCursor(page);
  if (!cursor) return { complete: true };
  if (snapshotNewestId !== undefined && compareIds(cursor, snapshotNewestId) <= 0) return { reached: true };
  return { cursor };
}

/**
 * Reconciles a freshly fetched contiguous window (messages from its newest down to the oldest fetched)
 * into the loaded pages. Cached messages inside the window (everything below `upperExclusive`, or
 * everything when it is undefined, down to the oldest fetched, or to the thread start when `complete`)
 * that were loaded before the fetch (`snapshotIds`) but are missing from it were deleted remotely and
 * are dropped; messages that were not in the snapshot (sent while the fetch was in flight) are kept.
 * Edits in the window replace the cached copies. Without `upperExclusive` (the newest window) it is
 * only valid when the window reaches the cached history (see `refreshStep`); with it, `fetched` must
 * be the page the server returns for `lastId = upperExclusive`.
 */
export function mergeRefreshWindow<M extends DmMessageLike, P extends ThreadPage<M>>(
  pages: readonly P[], fetched: readonly M[], complete: boolean, snapshotIds: ReadonlySet<string>, upperExclusive?: string,
): P[] {
  const present = new Set(fetched.map((message) => message.id));
  const lower = complete ? undefined : minId(present);
  if (!complete && lower === undefined) return upsertIntoPages(pages, fetched);
  const inWindow = (id: string) => (lower === undefined || compareIds(id, lower) >= 0)
    && (upperExclusive === undefined || compareIds(id, upperExclusive) < 0);
  const kept = pages.map((page) => ({
    ...page,
    messages: page.messages.filter((message) => present.has(message.id) || !snapshotIds.has(message.id) || !inWindow(message.id)),
  }));
  return upsertIntoPages(kept, fetched);
}

/**
 * When the fetched window does not reach the cached history (more new messages than the refresh fetches),
 * the loaded history is replaced by the fetched pages so no messages are skipped and pagination continues
 * from the window's oldest message. Messages sent while the fetch was in flight are carried over.
 */
export function replaceWithWindow<M extends DmMessageLike, P extends ThreadPage<M>>(
  current: readonly P[], fetchedPages: readonly P[], snapshotIds: ReadonlySet<string>,
): P[] {
  const fetched = loadedIds(fetchedPages);
  const lower = minId(fetched);
  const carried = flattenPages(current).filter((message) => !snapshotIds.has(message.id) && !fetched.has(message.id)
    && (lower === undefined || compareIds(message.id, lower) > 0));
  return upsertIntoPages(fetchedPages, carried);
}

export function removeFromPages<M extends DmMessageLike, P extends ThreadPage<M>>(pages: readonly P[], messageId: string): P[] {
  return pages.map((page) => ({ ...page, messages: page.messages.filter((message) => message.id !== messageId) }));
}

/**
 * `lastId` for the next (older) page while the server had more: the page's lowest message id (the server
 * paginates by descending id, so timestamps that are out of order never make pages overlap).
 */
export function nextCursor(page: ThreadPage | undefined): string | undefined {
  if (!page?.hasMore) return undefined;
  return minId(page.messages.map((message) => message.id));
}

/**
 * Merges an older page (fetched with `lastId = cursor`) into the pages as they are NOW, not as they were
 * when the fetch started, so sends, edits and deletes that landed while it was in flight survive. Every
 * fetched message is older than `cursor`, which was the oldest loaded id: none can have been touched
 * locally. Returns null when the history already ends (nothing to append) or another load already went
 * below `cursor`. (A history restart while in flight must be detected by the caller, e.g. an epoch: a
 * local delete of the oldest message also moves the oldest loaded id up, so ids alone cannot tell.)
 */
export function appendOlderPage<M extends DmMessageLike, P extends ThreadPage<M>>(
  pages: readonly P[], older: P, cursor: string,
): P[] | null {
  const last = pages[pages.length - 1];
  if (!last?.hasMore) return null;
  const oldest = minId(loadedIds(pages));
  if (oldest !== undefined && compareIds(oldest, cursor) < 0) return null;
  return [...pages, older];
}

/**
 * Re-chunks loaded pages into server-shaped pages of `pageSize` by descending id, with each page's
 * `lastId` param the lowest id of the page above it. Realtime refreshes and local sends add messages to
 * the newest page; without this it grows past the size of the newest refresh window, and the messages it
 * displaces would fall outside both the newest refresh and the older-page rotation (so remote edits and
 * deletes of them would never show). Older pages keep `hasMore: true`; the last keeps its own flag.
 */
export function repartitionPages<M extends DmMessageLike, P extends ThreadPage<M>>(
  pages: readonly P[], pageSize: number,
): { pages: P[]; pageParams: (string | undefined)[] } {
  if (!pages.length) return { pages: [], pageParams: [] };
  const byId = new Map<string, M>();
  for (const page of pages) for (const message of page.messages) if (!byId.has(message.id)) byId.set(message.id, message);
  const sorted = [...byId.values()].sort((a, b) => compareIds(b.id, a.id));
  const size = Math.max(1, Math.floor(pageSize));
  const chunks: M[][] = [];
  for (let start = 0; start < sorted.length; start += size) chunks.push(sorted.slice(start, start + size));
  if (!chunks.length) chunks.push([]);
  const last = pages[pages.length - 1];
  const nextPages = chunks.map((messages, index) => {
    const template = pages[Math.min(index, pages.length - 1)];
    const isLast = index === chunks.length - 1;
    return { ...template, messages: messages.sort(newestFirst), hasMore: isLast ? last.hasMore : true };
  });
  const pageParams = chunks.map((_chunk, index) => (index === 0 ? undefined : minId(chunks[index - 1].map((message) => message.id))));
  return { pages: nextPages, pageParams };
}

/** Latest activity of a conversation: its newest message, else its creation time. */
export function lastActivity(conversation: ConversationLike): string {
  const latest = latestMessage(conversation);
  return latest?.createdAt ?? conversation.createdAt ?? '';
}

export function latestMessage<M extends DmMessageLike>(conversation: ConversationLike<M>): M | undefined {
  const messages = conversation.messages ?? [];
  return messages.length ? [...messages].sort(newestFirst)[0] : undefined;
}

/** Most recently active first; ties (and conversations without dates) by newest id. */
export function sortConversations<C extends ConversationLike>(conversations: readonly C[]): C[] {
  return [...conversations].sort((a, b) => time(lastActivity(b)) - time(lastActivity(a)) || compareIds(b.id, a.id));
}

// --- People -----------------------------------------------------------------------------------------

/** Members other than the caller. Without a known caller id everyone is "other". */
export function otherMembers<U extends DmUserLike>(conversation: { members: U[] }, meId: string | null | undefined): U[] {
  return conversation.members.filter((member) => member.id !== meId);
}

export function displayName(user: { name?: string | null; username: string } | null | undefined): string {
  const name = user?.name?.trim();
  if (name) return name;
  return user?.username ? `@${user.username}` : 'Backspace member';
}

/**
 * Conversation title. Web shows the group name, else the other person's name, else "Group Chat"; native
 * lists the other members' names instead of the generic group label.
 */
export function conversationTitle(conversation: ConversationLike, meId: string | null | undefined): string {
  const name = conversation.name?.trim();
  if (name) return name;
  const others = otherMembers(conversation, meId);
  if (!others.length) return 'New conversation';
  if (others.length <= 3) return others.map(displayName).join(', ');
  return `${others.slice(0, 2).map(displayName).join(', ')} +${others.length - 2}`;
}

/** Web's conversation description: every member's @handle. */
export function memberHandles(members: readonly { username: string }[]): string {
  return members.filter((member) => member.username).map((member) => `@${member.username}`).join(' ');
}

export function memberCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'member' : 'members'}`;
}

/** The 1:1 conversation with `userId`, so "new message" to the same person reopens it. */
export function findDirectConversation<C extends ConversationLike>(conversations: readonly C[] | undefined, meId: string | null | undefined, userId: string): C | undefined {
  if (!meId) return undefined;
  return conversations?.find((conversation) => conversation.members.length === 2
    && conversation.members.some((member) => member.id === meId)
    && conversation.members.some((member) => member.id === userId));
}

/** List row subtitle: the latest message ("You: …" for the caller's own), else the members' handles. */
export function conversationPreview(conversation: ConversationLike, meId: string | null | undefined): string {
  const latest = latestMessage(conversation);
  if (!latest) return memberHandles(otherMembers(conversation, meId)) || 'No messages yet';
  const text = messageSummary(latest) || 'Message';
  if (meId && latest.authorId === meId) return `You: ${text}`;
  if (otherMembers(conversation, meId).length > 1) {
    const author = conversation.members.find((member) => member.id === latest.authorId);
    if (author) return `${author.name?.trim() || author.username}: ${text}`;
  }
  return text;
}

export function isOwnMessage(message: { authorId: string }, meId: string | null | undefined): boolean {
  return Boolean(meId) && message.authorId === meId;
}

/** True when `message` follows `older` from the same author within five minutes (grouped bubbles). */
export function isContinuation(message: DmMessageLike, older: DmMessageLike | undefined): boolean {
  if (!older || message.authorId !== older.authorId) return false;
  const gap = time(message.createdAt) - time(older.createdAt);
  return gap >= 0 && gap < 5 * 60_000;
}

// --- New conversation picker -----------------------------------------------------------------------

/** Search box text → GET /search/users query ("@ali " → "ali"). */
export function normalizeSearchQuery(query: string): string {
  return query.trim().replace(/^@+/, '').trim();
}

/** Drops the caller and anyone already in the conversation from search results. */
export function filterCandidates<U extends DmUserLike>(results: readonly U[] | undefined, meId: string | null | undefined, excludeIds: readonly string[] = []): U[] {
  const excluded = new Set(excludeIds);
  return (results ?? []).filter((user) => user.username && user.id !== meId && !excluded.has(user.id));
}

/** Adds the user, or removes them when already picked. */
export function toggleSelection<U extends { id: string }>(selected: readonly U[], user: U): U[] {
  return selected.some((item) => item.id === user.id) ? selected.filter((item) => item.id !== user.id) : [...selected, user];
}

/** Error copy after some PUT /conversation/{id}/member calls failed. */
export function addMembersError(failed: readonly string[]): string | null {
  if (!failed.length) return null;
  const names = failed.map((username) => `@${username}`).join(', ');
  return `Could not add ${names}. Try again.`;
}

// --- Text -------------------------------------------------------------------------------------------

/** Longest message the composer accepts. */
export const MAX_MESSAGE_LENGTH = 12_000;

interface SlateNode { text?: unknown; children?: unknown }

function inlineText(node: unknown): string {
  if (typeof node === 'string') return node;
  if (!node || typeof node !== 'object') return '';
  const { text, children } = node as SlateNode;
  if (typeof text === 'string') return text;
  if (Array.isArray(children)) return children.map(inlineText).join('');
  return '';
}

/**
 * A Slate node is a text leaf (`{ text: string }`) or an element whose `children` is a non-empty array
 * of Slate nodes. Anything else (e.g. a user typing `{"a":1}` or `[1,2]`) is plain text, not rich text.
 */
function isSlateNode(node: unknown, depth = 0): boolean {
  if (!node || typeof node !== 'object' || Array.isArray(node) || depth > 32) return false;
  const { text, children } = node as SlateNode;
  if (typeof text === 'string') return true;
  return Array.isArray(children) && children.length > 0 && children.every((child) => isSlateNode(child, depth + 1));
}

/** DM text is stringified Slate JSON (web ChatInput) or legacy plain text; returns readable text. */
export function plainText(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return value;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const blocks = Array.isArray(parsed) ? parsed : [parsed];
    if (!blocks.length || !blocks.every((block) => isSlateNode(block))) return value;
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

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// --- Time -------------------------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Compact list time: "now", "5m", "3h", "2d", "Mar 4", "Mar 4, 2025". */
export function formatListTime(iso: string | undefined, now: Date = new Date()): string {
  const value = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(value)) return '';
  const minutes = Math.floor((now.getTime() - value) / 60_000);
  if (minutes < 1) return 'now';
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  if (minutes < 7 * 24 * 60) return `${Math.floor(minutes / (24 * 60))}d`;
  const date = new Date(value);
  const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === now.getFullYear() ? day : `${day}, ${date.getFullYear()}`;
}

/** Bubble time: "3:04 PM" today, "Yesterday 3:04 PM", "Mar 4, 3:04 PM", or "Mar 4, 2025". */
export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hours = date.getHours();
  const clock = `${hours % 12 || 12}:${String(date.getMinutes()).padStart(2, '0')} ${hours < 12 ? 'AM' : 'PM'}`;
  const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay(date, now)) return clock;
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  if (sameDay(date, yesterday)) return `Yesterday ${clock}`;
  const day = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  if (date.getFullYear() === now.getFullYear()) return `${day}, ${clock}`;
  return `${day}, ${date.getFullYear()}`;
}

// --- Media ------------------------------------------------------------------------------------------

/** Public read URL for a Media row (web `pathToURL`): R2 → `<origin>/<path>`, URL → https path. Legacy → null. */
export function mediaUrl(media: DmMediaLike | null | undefined, r2Origin: string | undefined): string | null {
  if (!media?.path) return null;
  if (media.host === 'URL') return /^https:\/\//i.test(media.path) ? media.path : null;
  if (media.host === 'R2' && r2Origin) return `${r2Origin.replace(/\/+$/, '')}/${media.path.replace(/^\/+/, '')}`;
  return null;
}

const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'heif', 'avif', 'bmp']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi']);

/** How a message attachment is shown: inline image, or a labelled video / file chip. */
export function attachmentKind(media: { path: string; fileExtension?: string | null }): 'image' | 'video' | 'file' {
  const fromPath = /\.([a-z0-9]+)(?:[?#].*)?$/i.exec(media.path)?.[1];
  const extension = (media.fileExtension || fromPath || '').replace(/^\./, '').toLowerCase();
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (VIDEO_EXTENSIONS.has(extension)) return 'video';
  return 'file';
}

/** Readable text of a message for previews and labels, falling back to its attachments. */
export function messageSummary(message: { text: string; media?: readonly { path: string; fileExtension?: string | null }[] | null }): string {
  const text = oneLine(plainText(message.text));
  if (text) return text;
  const media = message.media ?? [];
  if (!media.length) return '';
  const kinds = media.map(attachmentKind);
  if (kinds.every((kind) => kind === 'image')) return media.length === 1 ? 'Photo' : `${media.length} photos`;
  if (kinds.every((kind) => kind === 'video')) return media.length === 1 ? 'Video' : `${media.length} videos`;
  return media.length === 1 ? 'Attachment' : `${media.length} attachments`;
}

/**
 * True when a thread request failed because the caller can no longer see the conversation (it was
 * deleted, or they left / were removed): the server answers 404 (or 403). Other failures are transient.
 */
export function isMembershipLoss(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('status' in error)) return false;
  const { status } = error as { status: unknown };
  return status === 403 || status === 404;
}

/**
 * Whether a background refresh that started at local-mutation version `startedAt` may still be applied.
 * A send/edit/delete that completed meanwhile bumps the version; the response may predate it (and would
 * resurrect a deleted message or undo an edit), so it is dropped and a fresh refresh requested instead.
 */
export function isRefreshCurrent(startedAt: number, current: number): boolean {
  return startedAt === current;
}
