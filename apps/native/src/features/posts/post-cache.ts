import type { Post } from '@backspace/api-client';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { queryKeys } from '@/lib/api/query-keys';
import { dataHasPost, type Identified, mapPostInData } from './feed-core';

/**
 * Applies `fn` to every cached copy of a post (feeds, detail, bookmarks). `fn` returning null removes
 * it from lists. Only queries whose data actually changed are written: `setQueryData` refreshes
 * `dataUpdatedAt` and clears invalidation, so touching unrelated queries would suppress their refetch.
 * Cache entries only ever hold parsed `Post` rows, so the cast is safe.
 */
export function updatePostInCaches(queryClient: QueryClient, postId: string, fn: (post: Post) => Post | null) {
  const apply = fn as unknown as (item: Identified) => Identified | null;
  for (const [queryKey, old] of queryClient.getQueriesData<unknown>({ queryKey: queryKeys.posts })) {
    const next = mapPostInData(old, postId, apply);
    if (next !== old) queryClient.setQueryData(queryKey, next);
  }
}

/**
 * Cancels in-flight fetches of post queries that hold this post, so a stale response cannot overwrite an
 * optimistic update. Returns the cancelled keys; pass them to `refetchCancelled` once the mutation settles.
 */
export async function cancelPostFetches(queryClient: QueryClient, postId: string): Promise<QueryKey[]> {
  const queries = queryClient.getQueryCache().findAll({
    queryKey: queryKeys.posts,
    fetchStatus: 'fetching',
    predicate: (query) => dataHasPost(query.state.data, postId),
  });
  await Promise.all(queries.map((query) => queryClient.cancelQueries({ queryKey: query.queryKey, exact: true })));
  return queries.map((query) => query.queryKey);
}

/** Restarts fetches that `cancelPostFetches` interrupted. */
export function refetchCancelled(queryClient: QueryClient, keys: readonly QueryKey[]) {
  for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey, exact: true });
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
