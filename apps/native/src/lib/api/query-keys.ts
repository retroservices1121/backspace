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

/** Communities (phase b). `all` prefixes every community key so one invalidation refreshes them all. */
export const communityKeys = {
  all: ['communities'] as const,
  mine: ['communities', 'mine'] as const,
  trending: ['communities', 'trending'] as const,
  /** Public preview (GET /community/{uuid}) of a community the caller has not joined. */
  preview: (uuid: string) => ['communities', 'preview', uuid] as const,
  /** Infinite query of a channel's messages, keyed by the numeric channel id. */
  messages: (channelId: string) => ['communities', 'messages', channelId] as const,
};

/** Direct messages (phase c). `all` prefixes every DM key so one invalidation refreshes them all. */
export const conversationKeys = {
  all: ['conversations'] as const,
  list: ['conversations', 'list'] as const,
  /** Infinite query of one conversation's pages (members + messages), keyed by conversation id. */
  thread: (conversationId: string) => ['conversations', 'thread', conversationId] as const,
  /** GET /search/users/{q} results for the new-message picker. */
  userSearch: (query: string) => ['conversations', 'user-search', query] as const,
};
