// Pure post-engagement rules (likes, reposts, bookmarks, reply counts) and cache patching. No React
// Native, Expo or workspace imports, so it compiles on its own for `node --test` (see tsconfig.test.json).
import { adjustCount } from './profile-core';

export type EngagementKind = 'like' | 'repost' | 'bookmark';

/** The parts of a feed / profile Post that engagement touches. Viewer-scoped rows: one row = "mine". */
export interface EngageablePost {
  id: string;
  likes?: unknown[];
  reposts?: unknown[];
  bookmarks?: unknown[];
  _count?: { likes?: number; reposts?: number; bookmarks?: number; comments?: number } | null;
}

const FIELDS = {
  like: { rows: 'likes', count: 'likes' },
  repost: { rows: 'reposts', count: 'reposts' },
  bookmark: { rows: 'bookmarks', count: 'bookmarks' },
} as const;

export function isEngaged(post: EngageablePost, kind: EngagementKind): boolean {
  const rows = post[FIELDS[kind].rows];
  return Array.isArray(rows) && rows.length > 0;
}

export function engagementCount(post: EngageablePost, kind: EngagementKind): number {
  const value = post._count?.[FIELDS[kind].count];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

/**
 * Copy of `post` with the viewer's like / repost / bookmark set to `on`. The count moves by one only when
 * the state actually flips, unless the server's exact `count` is given. Returns the same object when
 * nothing changes, so memoised rows do not re-render.
 */
export function withEngagement<T extends EngageablePost>(post: T, kind: EngagementKind, on: boolean, count?: number): T {
  const { rows, count: countKey } = FIELDS[kind];
  const flips = isEngaged(post, kind) !== on;
  const current = engagementCount(post, kind);
  const nextCount = count !== undefined && Number.isFinite(count) ? Math.max(0, count) : flips ? adjustCount(current, on ? 1 : -1) : current;
  if (!flips && nextCount === current) return post;
  return {
    ...post,
    [rows]: on ? (flips ? [{ mine: true }] : post[rows]) : [],
    _count: { ...(post._count ?? {}), [countKey]: nextCount },
  };
}

/** Copy of `post` with its reply count moved by `delta` (never below zero). */
export function withReplyDelta<T extends EngageablePost>(post: T, delta: number): T {
  const current = post._count?.comments;
  return { ...post, _count: { ...(post._count ?? {}), comments: adjustCount(typeof current === 'number' ? current : 0, delta) } };
}

function isPostWithId(value: unknown, postId: string): value is EngageablePost {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && String((value as { id?: unknown }).id) === postId && 'author' in value);
}

/**
 * Applies `patch` to every copy of post `postId` inside a cached query value: a post list, a single post,
 * or infinite-query pages (`{ pages: Post[][] }`). Anything else, and unchanged branches, keep their
 * identity so React Query only notifies queries that really changed.
 */
export function patchCachedPosts(data: unknown, postId: string, patch: (post: EngageablePost) => EngageablePost): unknown {
  if (Array.isArray(data)) {
    let changed = false;
    const next = data.map((item: unknown) => {
      const patched = patchCachedPosts(item, postId, patch);
      if (patched !== item) changed = true;
      return patched;
    });
    return changed ? next : data;
  }
  if (isPostWithId(data, postId)) return patch(data);
  if (data && typeof data === 'object' && Array.isArray((data as { pages?: unknown }).pages)) {
    const pages = (data as { pages: unknown[] }).pages;
    const nextPages = patchCachedPosts(pages, postId, patch);
    return nextPages === pages ? data : { ...data, pages: nextPages };
  }
  return data;
}
