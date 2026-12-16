// Pure profile rules. No React Native, Expo or workspace imports, so it compiles on its own for
// `node --test` (see tsconfig.test.json).

export type ProfileTab = 'posts' | 'replies' | 'media' | 'likes';

/** Tabs in web order (`pages/[username]/index.tsx` TAB_TO_PATH). */
export const PROFILE_TABS: readonly { key: ProfileTab; label: string }[] = [
  { key: 'posts', label: 'Posts' },
  { key: 'replies', label: 'Replies' },
  { key: 'media', label: 'Media' },
  { key: 'likes', label: 'Likes' },
];

export function isProfileTab(value: unknown): value is ProfileTab {
  return PROFILE_TABS.some((tab) => tab.key === value);
}

/** In-app route for a profile. Every author tap, @mention and search result links here. */
export function profileHref(username: string): `/user/${string}` {
  return `/user/${encodeURIComponent(username)}`;
}

export function followListHref(username: string, list: 'followers' | 'following'): `/user/${string}` {
  return `/user/${encodeURIComponent(username)}/${list}`;
}

/** Route params can be a string, an array (repeated params) or missing. Decodes and strips a leading @. */
export function usernameFromParam(raw: string | string[] | undefined): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return '';
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // Already decoded (or malformed): keep the raw value.
  }
  return decoded.trim().replace(/^@/, '');
}

export function sameUsername(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a.toLowerCase() === b.toLowerCase());
}

/**
 * Account ids the viewer follows, from GET /user/self `following` (Follow rows with `accountId`).
 * Web derives "is following" the same way (`pages/[username]/index.tsx`).
 */
export function followingIdsOf(self: unknown): Set<string> {
  const ids = new Set<string>();
  if (!self || typeof self !== 'object') return ids;
  const rows = (self as { following?: unknown }).following;
  if (!Array.isArray(rows)) return ids;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = (row as { accountId?: unknown }).accountId;
    if (typeof id === 'string' || typeof id === 'number') ids.add(String(id));
  }
  return ids;
}

/**
 * Returns a copy of the /user/self payload with `accountId` added to or removed from `following`, for
 * optimistic follow toggles. Unknown shapes come back unchanged.
 */
export function withFollowing<T>(self: T, accountId: string, follow: boolean): T {
  if (!self || typeof self !== 'object') return self;
  const rows = (self as { following?: unknown }).following;
  const list = Array.isArray(rows) ? rows : [];
  const without = list.filter((row) => !(row && typeof row === 'object' && String((row as { accountId?: unknown }).accountId) === accountId));
  return { ...self, following: follow ? [...without, { accountId }] : without };
}

/**
 * Identity of a cached /user/self payload (its `uuid`), or null. Optimistic rollbacks compare it with the
 * identity captured when the mutation started, so a request that fails after sign-out (or after another
 * account signed in) never writes the old account's state back into the cache.
 */
export function selfUuidOf(self: unknown): string | null {
  if (!self || typeof self !== 'object') return null;
  const uuid = (self as { uuid?: unknown }).uuid;
  return typeof uuid === 'string' && uuid.length > 0 ? uuid : null;
}

/** True when a rollback captured for `owner` may still be applied to the current cache. */
export function canRollBack(owner: string | null, currentSelf: unknown): boolean {
  return owner !== null && selfUuidOf(currentSelf) === owner;
}

/** Applies a follower delta to a count without going below zero. */
export function adjustCount(count: number, delta: number): number {
  return Math.max(0, (Number.isFinite(count) ? count : 0) + delta);
}

export type TextSegment = { kind: 'text'; text: string } | { kind: 'mention'; text: string; username: string };

/**
 * Splits post text into plain runs and `@username` mentions (letters, digits, underscore, like web
 * usernames). An @ inside a word (an email address) is not a mention.
 */
export function splitMentions(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  const pattern = /(^|[^A-Za-z0-9_@.])@([A-Za-z0-9_]{1,50})/g;
  let last = 0;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const start = match.index + match[1].length;
    if (start > last) segments.push({ kind: 'text', text: text.slice(last, start) });
    segments.push({ kind: 'mention', text: `@${match[2]}`, username: match[2] });
    last = start + match[2].length + 1;
  }
  if (last < text.length) segments.push({ kind: 'text', text: text.slice(last) });
  return segments;
}

/** Slate block elements web renders as their own line (`components/Rich/CustomElements.tsx`). */
const RICH_BLOCKS = new Set(['paragraph', 'heading-one', 'heading-two', 'block-quote', 'bulleted-list', 'list-item', 'check-list-item', 'code', 'title', 'table-cell']);
/** Void Slate elements (embedded media): no readable text. */
const RICH_VOIDS = new Set(['image', 'video', 'editable-void']);
const MAX_RICH_DEPTH = 32;

type RichNode = { text?: unknown; type?: unknown; user?: unknown; children?: unknown };

function isRichNode(value: unknown): value is RichNode {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** True when `value` looks like a serialized Slate document: an array of element nodes with children. */
function isRichDocument(value: unknown): value is RichNode[] {
  return Array.isArray(value) && value.length > 0 && value.every((node) => isRichNode(node) && Array.isArray(node.children));
}

/** Mention `user` → a username, or null when it is not a usable handle. */
function mentionUsername(user: unknown): string | null {
  if (typeof user !== 'string') return null;
  const username = user.trim().replace(/^@+/, '');
  return /^[A-Za-z0-9_]{1,50}$/.test(username) ? username : null;
}

function leafText(node: RichNode): string {
  if (typeof node.text === 'string') return node.text;
  if (!Array.isArray(node.children)) return '';
  return node.children.map((child) => (isRichNode(child) ? leafText(child) : '')).join('');
}

function pushText(segments: TextSegment[], text: string) {
  if (!text) return;
  const last = segments[segments.length - 1];
  if (last?.kind === 'text') segments[segments.length - 1] = { kind: 'text', text: last.text + text };
  else segments.push({ kind: 'text', text });
}

function walkRich(nodes: unknown[], segments: TextSegment[], depth: number) {
  if (depth > MAX_RICH_DEPTH) return;
  for (const node of nodes) {
    if (!isRichNode(node)) continue;
    const type = typeof node.type === 'string' ? node.type : null;
    if (type === 'mention') {
      const username = mentionUsername(node.user);
      if (username) segments.push({ kind: 'mention', text: `@${username}`, username });
      else pushText(segments, leafText(node));
      continue;
    }
    if (type && RICH_VOIDS.has(type)) continue;
    if (type && RICH_BLOCKS.has(type)) {
      const last = segments[segments.length - 1];
      if (last && !(last.kind === 'text' && last.text.endsWith('\n'))) pushText(segments, '\n');
    }
    if (typeof node.text === 'string') pushText(segments, node.text);
    else if (Array.isArray(node.children)) walkRich(node.children, segments, depth + 1);
  }
}

/**
 * Post text → plain runs and tappable mentions. Web stores posts either as plain text or as serialized
 * Slate JSON (`components/Rich/RichRender.tsx` tries `JSON.parse` first); mention elements carry the
 * username in `user`. Anything that is not a Slate document falls back to `splitMentions` on the raw text.
 */
export function richTextSegments(text: string): TextSegment[] {
  const trimmed = text.trim();
  if (trimmed.startsWith('[')) {
    let parsed: unknown = null;
    try { parsed = JSON.parse(trimmed); } catch { parsed = null; }
    if (isRichDocument(parsed)) {
      const segments: TextSegment[] = [];
      walkRich(parsed, segments, 0);
      // Drop blank lines left by empty paragraphs at either end.
      const first = segments[0];
      if (first?.kind === 'text') segments[0] = { kind: 'text', text: first.text.replace(/^\s+/, '') };
      const lastIndex = segments.length - 1;
      const last = segments[lastIndex];
      if (last?.kind === 'text') segments[lastIndex] = { kind: 'text', text: last.text.replace(/\s+$/, '') };
      return segments.filter((segment) => segment.text.length > 0);
    }
  }
  return splitMentions(text);
}

/** Readable plain text of a post (rich or plain), for previews such as a quoted parent post. */
export function richPlainText(text: string): string {
  return richTextSegments(text).map((segment) => segment.text).join('');
}

/**
 * True when the fetched profile is the signed-in account. Usernames are looked up exactly, so two accounts
 * may differ only by case: compare stable ids (uuid, else numeric id), never usernames.
 */
export function isSelfProfile(profile: { id?: unknown; uuid?: unknown } | null | undefined, self: unknown): boolean {
  if (!profile || !self || typeof self !== 'object') return false;
  const me = self as { id?: unknown; uuid?: unknown };
  const present = (value: unknown) => (typeof value === 'string' && value.length > 0) || typeof value === 'number';
  if (present(profile.uuid) && present(me.uuid)) return String(profile.uuid) === String(me.uuid);
  if (present(profile.id) && present(me.id)) return String(profile.id) === String(me.id);
  return false;
}

/** Search box text → query sent to the server, or '' when there is nothing worth searching. */
export function normalizeSearchQuery(text: string): string {
  return text.trim().replace(/^@+/, '').slice(0, 50);
}

/** 1234 → "1.2K", 1_500_000 → "1.5M" (web `makeShortNumber`). */
export function shortCount(value: number): string {
  const n = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  if (n < 1000) return String(n);
  const units: [number, string][] = [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']];
  for (const [size, suffix] of units) {
    if (n >= size) {
      const scaled = n / size;
      const text = scaled >= 100 ? Math.floor(scaled).toString() : (Math.floor(scaled * 10) / 10).toString();
      return `${text}${suffix}`;
    }
  }
  return String(n);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "Joined March 2024", or null for a missing or invalid date. */
export function joinedLabel(createdAt: string | null | undefined): string | null {
  if (!createdAt) return null;
  const date = new Date(createdAt);
  if (Number.isNaN(date.getTime())) return null;
  return `Joined ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** Relative age for post rows: now, 5m, 3h, 2d, then "Mar 4" (and the year when it differs). */
export function shortAge(iso: string, now: number = Date.now()): string {
  const time = new Date(iso).getTime();
  if (Number.isNaN(time)) return '';
  const seconds = Math.max(0, Math.floor((now - time) / 1000));
  if (seconds < 60) return 'now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d`;
  const date = new Date(time);
  const label = `${MONTHS[date.getMonth()].slice(0, 3)} ${date.getDate()}`;
  return date.getFullYear() === new Date(now).getFullYear() ? label : `${label}, ${date.getFullYear()}`;
}

export interface MediaRef {
  host: string;
  path: string;
}

/**
 * Public URL of a Media row, like web `mediaToURL`: R2 rows live under the public R2 origin, URL rows
 * store the full URL. Legacy hosts, NONE, a missing origin or a non-http(s) URL resolve to null.
 */
export function mediaUrl(media: MediaRef | null | undefined, r2Origin: string | null | undefined): string | null {
  if (!media || !media.path) return null;
  if (media.host === 'R2') {
    const origin = r2Origin?.trim().replace(/\/+$/, '');
    if (!origin || !/^https?:\/\//i.test(origin)) return null;
    return `${origin}/${media.path.replace(/^\/+/, '')}`;
  }
  if (media.host === 'URL') return /^https?:\/\//i.test(media.path) ? media.path : null;
  return null;
}

export function isVideoPath(media: { fileExtension?: string | null; path: string }): boolean {
  const extension = (media.fileExtension || media.path.split('.').pop() || '').toLowerCase();
  return ['mp4', 'm4v', 'mov', 'webm', 'avi', 'mkv'].includes(extension);
}

/**
 * Client-side limits for the profile editor. The server accepts any length, so these only keep the header
 * readable: 50 matches web's other name fields (`Settings/AccountForm.tsx`).
 */
export const MAX_NAME_LENGTH = 50;
export const MAX_BIO_LENGTH = 300;

export interface ProfileDraft {
  name: string;
  bio: string;
}

export type ProfileDraftErrors = Partial<Record<keyof ProfileDraft, string>>;

export function validateProfileDraft(draft: ProfileDraft): ProfileDraftErrors {
  const errors: ProfileDraftErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = 'Enter a display name.';
  else if (name.length > MAX_NAME_LENGTH) errors.name = `Use ${MAX_NAME_LENGTH} characters or fewer.`;
  if (draft.bio.trim().length > MAX_BIO_LENGTH) errors.bio = `Use ${MAX_BIO_LENGTH} characters or fewer.`;
  return errors;
}

/** Only the fields that changed (trimmed), so an unchanged save sends nothing. */
export function profileChanges(initial: ProfileDraft, draft: ProfileDraft): Partial<ProfileDraft> {
  const changes: Partial<ProfileDraft> = {};
  const name = draft.name.trim();
  const bio = draft.bio.trim();
  if (name !== initial.name.trim()) changes.name = name;
  if (bio !== initial.bio.trim()) changes.bio = bio;
  return changes;
}

/** User-facing message for a failed request. */
export function errorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
