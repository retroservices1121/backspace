/**
 * TanStack Query keys for Backspace (social) API data. Keep every social key here so invalidation stays
 * consistent. Keys for flag-gated features live alongside those features.
 */
export const queryKeys = {
  me: ['me'] as const,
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
