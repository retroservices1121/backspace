import type { ProfileTab } from './profile-core';

/**
 * Query keys for profiles, follow lists, post threads and user search. Post tabs and single posts sit
 * under `['posts', ...]` like every other cached Post list, so feed-wide optimistic engagement updates
 * (which patch all `['posts']` queries) also reach them. Replies hold Comment rows, so they live outside
 * that prefix.
 *
 * Usernames keep their exact case: GET /user/profile matches usernames exactly, so `@Alice` and `@alice`
 * are different lookups and must not share a cache entry.
 */
export const profileKeys = {
  all: ['profile'] as const,
  profile: (username: string) => ['profile', 'header', username] as const,
  posts: ['posts'] as const,
  postTabs: ['posts', 'profile'] as const,
  tab: (username: string, tab: Exclude<ProfileTab, 'replies'>) => ['posts', 'profile', username, tab] as const,
  post: (uuid: string) => ['posts', 'detail', uuid] as const,
  replyTabs: ['profile', 'replies'] as const,
  replies: (username: string) => ['profile', 'replies', username] as const,
  threadReplies: (postId: string) => ['profile', 'thread-replies', postId] as const,
  followLists: ['profile', 'follows'] as const,
  followList: (username: string, list: 'followers' | 'following') => ['profile', 'follows', username, list] as const,
  searchAll: ['user-search'] as const,
  // The server's prefix match is case-sensitive, so the key keeps the query's case.
  search: (query: string) => ['user-search', query] as const,
};
