import type { FeedFilter } from '@backspace/api-client';

/**
 * TanStack Query keys for Backspace (social) API data. Keep every social key here so invalidation stays
 * consistent. Keys for flag-gated features live alongside those features.
 *
 * Every query that caches Post rows sits under `posts`, so optimistic engagement updates can patch them
 * all with one `setQueriesData({ queryKey: queryKeys.posts })`.
 */
export const queryKeys = {
  me: ['me'] as const,
  posts: ['posts'] as const,
  feeds: ['posts', 'feed'] as const,
  feed: (filter: FeedFilter) => ['posts', 'feed', filter] as const,
  editPost: (uuid: string) => ['edit-post', uuid] as const,
  post: (uuid: string) => ['posts', 'detail', uuid] as const,
  bookmarks: ['posts', 'bookmarks'] as const,
  comments: (postId: string) => ['comments', postId] as const,
};
