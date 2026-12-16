import { type Community, type CommunityPreview, getCommunity, getMyCommunities, isApiError, getTrendingCommunities, joinCommunity, leaveCommunity, type MediaRow, type TrendingCommunity } from '@backspace/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Alert, AppState } from 'react-native';
import { useMe } from '@/hooks/use-me';
import { apiClient } from '@/lib/api/client';
import { communityKeys, queryKeys } from '@/lib/api/query-keys';
import { communityRole, type Identity, isMemberOf, mediaUrl, rollbackMembership } from './community-core';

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

export function useMyCommunities(watchAccess = false) {
  const query = useQuery({
    queryKey: communityKeys.mine,
    queryFn: () => getMyCommunities(apiClient),
    refetchInterval: watchAccess ? 30_000 : false,
    refetchOnMount: watchAccess ? 'always' : true,
  });
  const { refetch } = query;
  useEffect(() => {
    if (!watchAccess) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch({ cancelRefetch: false });
    });
    return () => subscription.remove();
  }, [watchAccess, refetch]);
  return query;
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

const membershipKey = [...communityKeys.all, 'membership'] as const;

function useMembershipUpdates() {
  const queryClient = useQueryClient();
  const onMutate = async (uuid: string, joining?: Community) => {
    const query = queryClient.getQueryCache().find({ queryKey: communityKeys.mine });
    await queryClient.cancelQueries({ queryKey: communityKeys.mine });
    if (!query || query !== queryClient.getQueryCache().find({ queryKey: communityKeys.mine })) return;
    const current = queryClient.getQueryData<Community[]>(communityKeys.mine);
    if (!current) return;
    const index = current.findIndex((item) => item.uuid === uuid);
    if (joining ? index >= 0 : index < 0) return;
    queryClient.setQueryData(communityKeys.mine, joining ? [...current, joining] : current.filter((item) => item.uuid !== uuid));
    return { query, uuid, previous: current[index], index };
  };

  const rollback = (change: Awaited<ReturnType<typeof onMutate>>) => {
    // A cleared cache belongs to a different session, even if the key is the same.
    if (!change || change.query !== queryClient.getQueryCache().find({ queryKey: communityKeys.mine })) return;
    queryClient.setQueryData<Community[]>(communityKeys.mine, (current) =>
      rollbackMembership(current, change.uuid, change.previous, change.index));
  };

  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: communityKeys.mine }),
    queryClient.invalidateQueries({ queryKey: communityKeys.trending }),
    // Memberships also live in GET /user/self (composer targets on web).
    queryClient.invalidateQueries({ queryKey: queryKeys.me }),
  ]);
  // The settling mutation is still counted. Wait for other joins and leaves to finish.
  const onSettled = () => queryClient.isMutating({ mutationKey: membershipKey }) === 1 ? refresh() : undefined;
  return { onMutate, rollback, onSettled };
}

/** POST /member/{id}. Optimistically moves the community into "My communities", then refetches. */
export function useJoinCommunity() {
  const me = useMyIdentity();
  const { onMutate, rollback, onSettled } = useMembershipUpdates();
  return useMutation({
    mutationKey: membershipKey,
    mutationFn: (row: TrendingCommunity) => joinCommunity(apiClient, row.id),
    onMutate: (row: TrendingCommunity) => onMutate(row.uuid, optimisticCommunity(row, me)),
    // Alerts live here (not in `mutate` callbacks): the optimistic move unmounts the row that started it.
    onError: (error, row, context) => {
      rollback(context);
      Alert.alert(`Could not join ${row.name}`, error instanceof Error ? error.message : 'Try again.');
    },
    onSettled,
  });
}

/** DELETE /member/{id}. Optimistically removes the community from "My communities", then refetches. */
export function useLeaveCommunity() {
  const { onMutate, rollback, onSettled } = useMembershipUpdates();
  return useMutation({
    mutationKey: membershipKey,
    mutationFn: (community: Pick<Community, 'id' | 'uuid'>) => leaveCommunity(apiClient, community.id),
    onMutate: (community: Pick<Community, 'id' | 'uuid'>) => onMutate(community.uuid),
    onError: (error, _community, context) => {
      rollback(context);
      Alert.alert('Could not leave the community', error instanceof Error ? error.message : 'Try again.');
    },
    onSettled,
  });
}

/**
 * One community by uuid. Full rows (rooms, members) only come from GET /communities (the caller's
 * memberships); for other communities GET /community/{uuid} returns a public preview (trending rows are
 * used while it loads).
 */
export function useCommunity(uuid: string | undefined, watchAccess = false) {
  const mine = useMyCommunities(watchAccess);
  const trending = useTrendingCommunities();
  const me = useMyIdentity();
  const community = uuid ? mine.data?.find((item) => item.uuid === uuid) : undefined;
  const lookup = useQuery({
    queryKey: communityKeys.preview(uuid ?? ''),
    queryFn: async (): Promise<CommunityPreview | null> => {
      try {
        return await getCommunity(apiClient, uuid ?? '');
      } catch (error) {
        // Private, archived or unknown: a definite "not found", not an error to retry.
        if (isApiError(error) && error.status === 404) return null;
        throw error;
      }
    },
    enabled: Boolean(uuid) && mine.isSuccess && !community,
    staleTime: 60_000,
  });
  const fromTrending = uuid && !community ? trending.data?.find((item) => item.uuid === uuid) : undefined;
  const preview: CommunityPreview | undefined = community ? undefined : lookup.data ?? fromTrending;
  const isMember = community ? isMemberOf(community, me) || community.optimistic === true : false;
  const role = community ? communityRole(community, me) : 'EVERYONE';
  return {
    community,
    preview,
    me,
    isMember,
    /** Banned: the membership row stays (the server refuses to delete it), so offer neither Join nor Leave. */
    isBlocked: role === 'BLOCKED',
    role,
    isLoading: mine.isLoading || (!community && !preview && (lookup.isLoading || lookup.isFetching)),
    isError: (mine.isError && (watchAccess || !community)) || (!community && !preview && lookup.isError),
    error: mine.error ?? lookup.error,
    isRefetching: mine.isRefetching,
    refetch: () => Promise.all([mine.refetch(), trending.refetch(), ...(community ? [] : [lookup.refetch()])]),
  };
}
