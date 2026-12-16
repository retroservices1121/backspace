// Pure feed pagination and cache helpers. No React Native, Expo or workspace imports, so it compiles on
// its own for `node --test` (see tsconfig.test.json).

/** Legacy servers omit canRead. Only public channels can safely fall back to their permission. */
export function canReadPost(post: {
  canRead?: boolean;
  message?: { channel?: { readPermission?: string } | null } | null;
}): boolean {
  return post.canRead ?? (!post.message || post.message.channel?.readPermission === 'EVERYONE');
}

export interface Identified {
  id: string;
}

/** Flattens feed pages in order, keeping the first copy of any post that appears on more than one page. */
export function mergeFeedPages<T extends Identified>(pages: readonly (readonly T[])[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const page of pages) {
    for (const item of page) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

/**
 * The `before` cursor for the next feed page, or undefined when the feed is exhausted. Stops when the
 * last page is short (fewer than `limit` items) or when it repeats a post from an earlier page, which is
 * what a server that ignores `before` does (it answers the first page again).
 */
export function nextFeedCursor<T extends Identified>(pages: readonly (readonly T[])[], limit: number): string | undefined {
  const last = pages[pages.length - 1];
  if (!last || last.length === 0 || last.length < limit) return undefined;
  const earlier = new Set<string>();
  for (let i = 0; i < pages.length - 1; i += 1) for (const item of pages[i]) earlier.add(item.id);
  if (last.some((item) => earlier.has(item.id))) return undefined;
  return last[last.length - 1].id;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function mapList(list: readonly unknown[], id: string, fn: (item: Identified) => Identified | null): unknown[] {
  let changed = false;
  const out: unknown[] = [];
  for (const item of list) {
    if (isRecord(item) && item.id === id) {
      const next = fn(item as unknown as Identified);
      if (next !== (item as unknown)) changed = true;
      if (next) out.push(next);
    } else {
      out.push(item);
    }
  }
  return changed ? out : (list as unknown[]);
}

/**
 * Applies `fn` to the post with `id` inside any cached query shape that holds posts: a single post, an
 * array of posts, or TanStack infinite data (`{ pages: Post[][] }`). `fn` returning null removes the
 * post from lists (a single cached post becomes null). Returns the same reference when nothing matched.
 */
export function mapPostInData(data: unknown, id: string, fn: (item: Identified) => Identified | null): unknown {
  if (Array.isArray(data)) return mapList(data, id, fn);
  if (!isRecord(data)) return data;
  if (Array.isArray(data.pages)) {
    let changed = false;
    const pages = data.pages.map((page: unknown) => {
      if (!Array.isArray(page)) return page;
      const next = mapList(page, id, fn);
      if (next !== page) changed = true;
      return next;
    });
    return changed ? { ...data, pages } : data;
  }
  if (data.id === id) return fn(data as unknown as Identified);
  return data;
}

/** Whether a cached query shape (single post, list or infinite pages) holds the post with `id`. */
export function dataHasPost(data: unknown, id: string): boolean {
  const has = (list: readonly unknown[]) => list.some((item) => isRecord(item) && item.id === id);
  if (Array.isArray(data)) return has(data);
  if (!isRecord(data)) return false;
  if (Array.isArray(data.pages)) return data.pages.some((page: unknown) => Array.isArray(page) && has(page));
  return data.id === id;
}

/** Adds `item` to the top of the first page of infinite feed data (or the front of a list). */
export function prependToData(data: unknown, item: Identified): unknown {
  if (Array.isArray(data)) return [item, ...data.filter((entry) => !(isRecord(entry) && entry.id === item.id))];
  if (isRecord(data) && Array.isArray(data.pages) && data.pages.length > 0) {
    const [first, ...rest] = data.pages as unknown[][];
    return { ...data, pages: [[item, ...first.filter((entry) => !(isRecord(entry) && entry.id === item.id))], ...rest] };
  }
  return data;
}

// --- Engagement ---------------------------------------------------------------------------------------

export interface PostCounts {
  likes: number;
  comments: number;
  reposts: number;
  bookmarks: number;
}

/** The post fields the action bar reads. `likes`/`reposts`/`bookmarks` hold only the caller's own row. */
export interface EngagementPost extends Identified {
  likes: unknown[];
  reposts: unknown[];
  bookmarks: unknown[];
  _count: PostCounts;
  viewCount: number;
}

/** Stand-in for the caller's own like/repost/bookmark row after an optimistic toggle. */
const MINE: readonly unknown[] = [{ mine: true }];

type Toggle = 'likes' | 'reposts' | 'bookmarks';

/**
 * Sets whether the caller has liked / reposted / bookmarked the post. Without `count` the total moves
 * by one (optimistic); with `count` (the server's answer) the total is replaced.
 */
export function withToggle<T extends EngagementPost>(post: T, kind: Toggle, mine: boolean, count?: number): T {
  const was = post[kind].length > 0;
  const current = post._count[kind];
  const nextCount = count ?? Math.max(0, current + (mine === was ? 0 : mine ? 1 : -1));
  return { ...post, [kind]: mine ? MINE : [], _count: { ...post._count, [kind]: nextCount } };
}

export function isMine(post: EngagementPost, kind: Toggle): boolean {
  return post[kind].length > 0;
}

export function withCommentDelta<T extends EngagementPost>(post: T, delta: number): T {
  return { ...post, _count: { ...post._count, comments: Math.max(0, post._count.comments + delta) } };
}

export function withViewCount<T extends EngagementPost>(post: T, viewCount: number): T {
  return viewCount === post.viewCount ? post : { ...post, viewCount };
}

export interface EngagementComment extends Identified {
  likes: unknown[];
  _count: { likes: number };
}

export function withCommentLike<T extends EngagementComment>(comment: T, mine: boolean, count?: number): T {
  const was = comment.likes.length > 0;
  const nextCount = count ?? Math.max(0, comment._count.likes + (mine === was ? 0 : mine ? 1 : -1));
  return { ...comment, likes: mine ? MINE : [], _count: { ...comment._count, likes: nextCount } };
}

/** True when a thread route's `reply` param asks to focus the reply box (`/post/[uuid]?reply=1`). */
export function wantsReplyFocus(param: string | string[] | undefined): boolean {
  const value = Array.isArray(param) ? param[0] : param;
  return value === '1' || value === 'true';
}
