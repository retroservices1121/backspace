import type { ProfileTab } from './profile-core';

/**
 * Query keys for profiles, follow lists and user search. Post tabs sit under `['posts', ...]` like every
 * other cached Post list, so feed-wide optimistic engagement updates (which patch all `['posts']`
 * queries) also reach profile tabs. Replies hold Comment rows, so they live outside that prefix.
 */
export const profileKeys = {
  all: ['profile'] as const,
  profile: (username: string) => ['profile', 'header', username.toLowerCase()] as const,
  postTabs: ['posts', 'profile'] as const,
  tab: (username: string, tab: Exclude<ProfileTab, 'replies'>) => ['posts', 'profile', username.toLowerCase(), tab] as const,
  replies: (username: string) => ['profile', 'replies', username.toLowerCase()] as const,
  followLists: ['profile', 'follows'] as const,
  followList: (username: string, list: 'followers' | 'following') => ['profile', 'follows', username.toLowerCase(), list] as const,
  // The server's prefix match is case-sensitive, so the key keeps the query's case.
  search: (query: string) => ['user-search', query] as const,
};
