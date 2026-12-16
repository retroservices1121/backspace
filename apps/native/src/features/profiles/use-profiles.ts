import {
  ApiError,
  getFollowers,
  getFollowing,
  getProfile,
  getUserLikes,
  getUserMedia,
  getUserPosts,
  getUserReplies,
  type Profile,
  type ProfilePost,
  searchUsers,
  setFollow,
} from '@backspace/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { adjustCount, canRollBack, followingIdsOf, normalizeSearchQuery, type ProfileTab, selfUuidOf, withFollowing } from './profile-core';
import { profileKeys } from './query-keys';

/** 4xx answers (missing user, bad request) will not change on retry. */
function retryTransient(count: number, error: unknown) {
  return !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2;
}

export function useProfile(username: string) {
  return useQuery({
    queryKey: profileKeys.profile(username),
    queryFn: () => getProfile(apiClient, username),
    enabled: username.length > 0,
    retry: retryTransient,
  });
}

const POST_TAB_LOADERS = { posts: getUserPosts, media: getUserMedia, likes: getUserLikes } as const;

/** Posts, Media or Likes tab (the server returns the newest 50; there is no cursor to page with). */
export function useProfilePosts(username: string, tab: Exclude<ProfileTab, 'replies'>, enabled: boolean) {
  return useQuery<ProfilePost[]>({
    queryKey: profileKeys.tab(username, tab),
    queryFn: () => POST_TAB_LOADERS[tab](apiClient, username),
    enabled: enabled && username.length > 0,
    staleTime: 15_000,
    retry: retryTransient,
  });
}

export function useProfileReplies(username: string, enabled: boolean) {
  return useQuery({
    queryKey: profileKeys.replies(username),
    queryFn: () => getUserReplies(apiClient, username),
    enabled: enabled && username.length > 0,
    staleTime: 15_000,
    retry: retryTransient,
  });
}

export function useFollowList(username: string, list: 'followers' | 'following') {
  return useQuery({
    queryKey: profileKeys.followList(username, list),
    queryFn: () => (list === 'followers' ? getFollowers : getFollowing)(apiClient, username),
    enabled: username.length > 0,
    retry: retryTransient,
  });
}

/** Ids the signed-in user follows, from the cached /user/self payload. */
export function useFollowingIds(): Set<string> {
  const me = useMe();
  return useMemo(() => followingIdsOf(me.data), [me.data]);
}

type FollowVars = { accountId: string; follow: boolean; username?: string };
/** `owner` is the signed-in account (self uuid) the optimistic update was applied for. */
type FollowContext = { owner: string | null; profileKey?: readonly unknown[] };

function withFollowerDelta(profile: Profile | null | undefined, delta: number): Profile | null | undefined {
  return profile ? { ...profile, _count: { ...profile._count, followers: adjustCount(profile._count.followers, delta) } } : profile;
}

/**
 * Follow / unfollow with an optimistic update of the viewer's `following` rows and the profile's follower
 * count. On failure the change is undone by applying the inverse to the *current* cache, and only while the
 * same account is still signed in: snapshots are never written back, so a request that fails after
 * sign-out (which clears the cache) or after an account switch cannot restore another account's data.
 * The follow lists and both profiles refetch afterwards.
 */
export function useFollowMutation() {
  const queryClient = useQueryClient();
  return useMutation<void, Error, FollowVars, FollowContext>({
    mutationFn: ({ accountId, follow }) => setFollow(apiClient, { accountId, follow }),
    onMutate: async ({ accountId, follow, username }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.me });
      const currentMe = queryClient.getQueryData(queryKeys.me);
      const owner = selfUuidOf(currentMe);
      if (currentMe) queryClient.setQueryData(queryKeys.me, withFollowing(currentMe, accountId, follow));
      if (!username) return { owner };
      const profileKey = profileKeys.profile(username);
      await queryClient.cancelQueries({ queryKey: profileKey });
      queryClient.setQueryData<Profile | null>(profileKey, (old) => withFollowerDelta(old, follow ? 1 : -1));
      return { owner, profileKey };
    },
    onError: (_error, { accountId, follow }, context) => {
      const currentMe = queryClient.getQueryData(queryKeys.me);
      if (!context || !canRollBack(context.owner, currentMe)) return;
      queryClient.setQueryData(queryKeys.me, withFollowing(currentMe, accountId, !follow));
      if (context.profileKey) queryClient.setQueryData<Profile | null>(context.profileKey, (old) => withFollowerDelta(old, follow ? -1 : 1));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
      // Both the followed profile and the viewer's own header counts change.
      void queryClient.invalidateQueries({ queryKey: profileKeys.all });
    },
  });
}

export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Debounced user search; an empty query shows nothing and makes no request. */
export function useUserSearch(text: string) {
  const query = normalizeSearchQuery(useDebouncedValue(text, 300));
  const result = useQuery({
    queryKey: profileKeys.search(query),
    queryFn: () => searchUsers(apiClient, query),
    enabled: query.length > 0,
    staleTime: 30_000,
    retry: retryTransient,
    placeholderData: (previous) => previous,
  });
  const pending = normalizeSearchQuery(text) !== query;
  return { ...result, query, pending };
}
