import { type Community, getMyCommunities, getTrendingCommunities, joinCommunity, leaveCommunity, type MediaRow, type TrendingCommunity } from '@backspace/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { communityKeys, queryKeys } from '@/lib/api/query-keys';
import { type Identity, isMemberOf, mediaUrl, roleFor } from './community-core';

/** How many trending communities the Discover section asks for (server max is 20). */
export const TRENDING_LIMIT = 10;

const R2_PUBLIC_URL = process.env.EXPO_PUBLIC_R2_PUBLIC_URL;

/** Read URL for a Media row, or null (legacy hosts, or no R2 origin configured): show the fallback. */
export function resolveMedia(media: MediaRow | null | undefined): string | null {
  return mediaUrl(media, R2_PUBLIC_URL);
}

/** The signed-in user as an identity for membership checks (`id` and `uuid` from GET /user/self). */
export function useMyIdentity(): Identity | null {
  const me = useMe().data;
  return me ? { id: me.id ?? null, uuid: me.uuid } : null;
}

export function useMyCommunities() {
  return useQuery({ queryKey: communityKeys.mine, queryFn: () => getMyCommunities(apiClient) });
}

export function useTrendingCommunities() {
  return useQuery({ queryKey: communityKeys.trending, queryFn: () => getTrendingCommunities(apiClient, TRENDING_LIMIT), staleTime: 60_000 });
}

/** Member count for a full community (its member list), a trending row, or an optimistic join. */
export function memberCountOf(community: Community | TrendingCommunity): number {
  if (typeof community.memberCount === 'number') return community.memberCount;
  return Array.isArray(community.members) ? community.members.length : 0;
}

/** A placeholder "my community" built from a trending row while the join request is in flight. */
function optimisticCommunity(row: TrendingCommunity, me: Identity | null): Community {
  return {
    id: row.id, uuid: row.uuid, name: row.name, description: row.description ?? null, avatar: row.avatar ?? null, banner: null,
    channels: [], tiers: [], memberCount: row.memberCount + 1, optimistic: true,
    members: me ? [{ role: 'MEMBER', userId: me.id ?? undefined, user: { id: me.id ?? undefined, uuid: me.uuid ?? undefined, username: '', name: '' } }] : [],
  };
}

function useRefreshCommunities() {
  const queryClient = useQueryClient();
  return () => Promise.all([
    queryClient.invalidateQueries({ queryKey: communityKeys.mine }),
    queryClient.invalidateQueries({ queryKey: communityKeys.trending }),
    // Memberships also live in GET /user/self (composer targets on web).
    queryClient.invalidateQueries({ queryKey: queryKeys.me }),
  ]);
}

/** POST /member/{id}. Optimistically moves the community into "My communities", then refetches. */
export function useJoinCommunity() {
  const queryClient = useQueryClient();
  const me = useMyIdentity();
  const refresh = useRefreshCommunities();
  return useMutation({
    mutationFn: (row: TrendingCommunity) => joinCommunity(apiClient, row.id),
    onMutate: async (row) => {
      await queryClient.cancelQueries({ queryKey: communityKeys.mine });
      const previous = queryClient.getQueryData<Community[]>(communityKeys.mine);
      if (previous && !previous.some((community) => community.uuid === row.uuid)) {
        queryClient.setQueryData<Community[]>(communityKeys.mine, [...previous, optimisticCommunity(row, me)]);
      }
      return { previous };
    },
    // Alerts live here (not in `mutate` callbacks): the optimistic move unmounts the row that started it.
    onError: (error, row, context) => {
      if (context?.previous) queryClient.setQueryData(communityKeys.mine, context.previous);
      Alert.alert(`Could not join ${row.name}`, error instanceof Error ? error.message : 'Try again.');
    },
    onSettled: () => refresh(),
  });
}

/** DELETE /member/{id}. Optimistically removes the community from "My communities", then refetches. */
export function useLeaveCommunity() {
  const queryClient = useQueryClient();
  const refresh = useRefreshCommunities();
  return useMutation({
    mutationFn: (community: Pick<Community, 'id' | 'uuid'>) => leaveCommunity(apiClient, community.id),
    onMutate: async (community) => {
      await queryClient.cancelQueries({ queryKey: communityKeys.mine });
      const previous = queryClient.getQueryData<Community[]>(communityKeys.mine);
      if (previous) queryClient.setQueryData<Community[]>(communityKeys.mine, previous.filter((item) => item.uuid !== community.uuid));
      return { previous };
    },
    onError: (error, _community, context) => {
      if (context?.previous) queryClient.setQueryData(communityKeys.mine, context.previous);
      Alert.alert('Could not leave the community', error instanceof Error ? error.message : 'Try again.');
    },
    onSettled: () => refresh(),
  });
}

/**
 * One community by uuid. There is no "get one community" route, so it comes from GET /communities (the
 * caller's memberships) and, for communities the caller has not joined, from the trending list as a preview.
 */
export function useCommunity(uuid: string | undefined) {
  const mine = useMyCommunities();
  const trending = useTrendingCommunities();
  const me = useMyIdentity();
  const community = uuid ? mine.data?.find((item) => item.uuid === uuid) : undefined;
  const preview = uuid && !community ? trending.data?.find((item) => item.uuid === uuid) : undefined;
  const isMember = community ? isMemberOf(community, me) || community.optimistic === true : false;
  return {
    community,
    preview,
    me,
    isMember,
    role: community ? roleFor(community.members, me) : 'EVERYONE',
    isLoading: mine.isLoading || (!community && trending.isLoading),
    isError: mine.isError && !community,
    error: mine.error,
    isRefetching: mine.isRefetching,
    refetch: () => Promise.all([mine.refetch(), trending.refetch()]),
  };
}
