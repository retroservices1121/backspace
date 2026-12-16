import type { Post } from '@backspace/api-client';
import type { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/api/query-keys';
import { type Identified, mapPostInData } from './feed-core';

/**
 * Applies `fn` to every cached copy of a post (feeds, detail, bookmarks). `fn` returning null removes
 * it from lists. Cache entries only ever hold parsed `Post` rows, so the cast is safe.
 */
export function updatePostInCaches(queryClient: QueryClient, postId: string, fn: (post: Post) => Post | null) {
  const apply = fn as unknown as (item: Identified) => Identified | null;
  queryClient.setQueriesData<unknown>({ queryKey: queryKeys.posts }, (old: unknown) => mapPostInData(old, postId, apply));
}

/** The freshest cached copy of a post, looked up by uuid across every post query. */
export function findCachedPost(queryClient: QueryClient, uuid: string): Post | undefined {
  const detail = queryClient.getQueryData<Post | null>(queryKeys.post(uuid));
  if (detail) return detail;
  for (const [, data] of queryClient.getQueriesData<unknown>({ queryKey: queryKeys.posts })) {
    const lists: unknown[] = Array.isArray(data) ? [data] : (data && typeof data === 'object' && Array.isArray((data as { pages?: unknown }).pages)) ? (data as { pages: unknown[] }).pages : [];
    for (const list of lists) {
      if (!Array.isArray(list)) continue;
      const hit = (list as Post[]).find((item) => item && item.uuid === uuid);
      if (hit) return hit;
    }
  }
  return undefined;
}
