import { FEED_PAGE_SIZE, type FeedFilter, getFeed, type Post } from '@backspace/api-client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { mergeFeedPages, nextFeedCursor } from './feed-core';

/**
 * One home feed filter as an infinite list. Pages ask for `before=<last post id>`; pagination stops on a
 * short page or when the server ignores the cursor and repeats posts (see `nextFeedCursor`).
 */
export function useFeed(filter: FeedFilter) {
  const query = useInfiniteQuery({
    queryKey: queryKeys.feed(filter),
    queryFn: ({ pageParam }) => getFeed(apiClient, { filter, before: pageParam, limit: FEED_PAGE_SIZE }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (_last, pages) => nextFeedCursor(pages, FEED_PAGE_SIZE),
  });
  const posts = useMemo<Post[]>(() => mergeFeedPages(query.data?.pages ?? []), [query.data]);
  return { ...query, posts };
}
