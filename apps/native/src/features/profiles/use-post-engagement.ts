import {
  createPostReply,
  getPostByUuid,
  getPostReplies,
  type PostToggle,
  type ProfilePost,
  type ProfileReply,
  setPostBookmarked,
  setPostLiked,
  setPostReposted,
} from '@backspace/api-client';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert } from 'react-native';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { type EngageablePost, type EngagementKind, isEngaged, patchCachedPosts, withEngagement, withReplyDelta } from './post-engagement-core';
import { canRollBack, selfUuidOf } from './profile-core';
import { profileKeys } from './query-keys';

/** Patches post `postId` in every cached query under `['posts']` (profile tabs, threads, feeds). */
function patchPost(queryClient: QueryClient, postId: string, patch: (post: EngageablePost) => EngageablePost) {
  queryClient.setQueriesData<unknown>({ queryKey: profileKeys.posts }, (data: unknown) => patchCachedPosts(data, postId, patch));
}

/** Matches `profileKeys.tab(username, 'likes')` entries only. */
function isLikesTab(query: { queryKey: readonly unknown[] }): boolean {
  return query.queryKey[3] === 'likes';
}

const SENDERS: Record<EngagementKind, (postId: string, on: boolean) => Promise<PostToggle | void>> = {
  like: (postId, on) => setPostLiked(apiClient, postId, on),
  repost: (postId, on) => setPostReposted(apiClient, postId, on),
  bookmark: (postId, on) => setPostBookmarked(apiClient, postId, on),
};

const FAILURE: Record<EngagementKind, string> = { like: 'like', repost: 'repost', bookmark: 'bookmark' };

/**
 * Like, repost or bookmark toggle for one post, applied optimistically to every cached copy. Repost and
 * bookmark answers carry the exact count, which replaces the optimistic one. A failure undoes the change
 * on the current cache only while the same account is signed in (see `canRollBack`).
 */
export function useEngagementToggle(post: ProfilePost, kind: EngagementKind) {
  const queryClient = useQueryClient();
  const mutation = useMutation<PostToggle | void, Error, boolean, { owner: string | null }>({
    mutationFn: (on) => SENDERS[kind](post.id, on),
    onMutate: async (on) => {
      await queryClient.cancelQueries({ queryKey: profileKeys.posts });
      patchPost(queryClient, post.id, (cached) => withEngagement(cached, kind, on));
      return { owner: selfUuidOf(queryClient.getQueryData(queryKeys.me)) };
    },
    onSuccess: (result, _on, context) => {
      // An answer that lands after a sign-out / account switch describes the previous account: drop it.
      if (!result || !context || !canRollBack(context.owner, queryClient.getQueryData(queryKeys.me))) return;
      patchPost(queryClient, post.id, (cached) => withEngagement(cached, kind, result.mine, result.count));
    },
    onError: (_error, on, context) => {
      if (!context || !canRollBack(context.owner, queryClient.getQueryData(queryKeys.me))) return;
      patchPost(queryClient, post.id, (cached) => withEngagement(cached, kind, !on));
      Alert.alert(`Could not update ${FAILURE[kind]}`, 'Check your connection and try again.');
    },
    onSettled: () => {
      // Likes tabs change membership, not just counts. Mounted tabs (screens stay mounted in the stack)
      // refetch now; unmounted ones refetch when they next mount.
      if (kind === 'like') void queryClient.invalidateQueries({ queryKey: profileKeys.postTabs, predicate: isLikesTab });
    },
  });
  const active = isEngaged(post, kind);
  return { active, pending: mutation.isPending, toggle: () => { if (!mutation.isPending) mutation.mutate(!active); } };
}

/** One post by uuid for the thread screen (null when missing or hidden from the viewer). */
export function usePostThread(uuid: string) {
  return useQuery<ProfilePost | null>({
    queryKey: profileKeys.post(uuid),
    queryFn: () => getPostByUuid(apiClient, uuid),
    enabled: uuid.length > 0,
  });
}

export function useThreadReplies(postId: string | undefined) {
  return useQuery<ProfileReply[]>({
    queryKey: profileKeys.threadReplies(postId ?? ''),
    queryFn: () => getPostReplies(apiClient, postId ?? ''),
    enabled: Boolean(postId),
  });
}

/**
 * Posts a reply, appends it to the thread and bumps the post's reply count everywhere it is cached. A reply
 * that lands after a sign-out or account switch is not written into the (cleared) cache of the next account.
 */
export function useCreateReply(postId: string) {
  const queryClient = useQueryClient();
  return useMutation<ProfileReply, Error, string, { owner: string | null }>({
    mutationFn: (text) => createPostReply(apiClient, { postId, text }),
    onMutate: () => ({ owner: selfUuidOf(queryClient.getQueryData(queryKeys.me)) }),
    onSuccess: (reply, _text, context) => {
      if (!context || !canRollBack(context.owner, queryClient.getQueryData(queryKeys.me))) return;
      queryClient.setQueryData<ProfileReply[]>(profileKeys.threadReplies(postId), (old) => (old ? [...old, reply] : [reply]));
      patchPost(queryClient, postId, (cached) => withReplyDelta(cached, 1));
      // The viewer's Replies tab gains a row: refetch it if mounted, otherwise on next mount.
      void queryClient.invalidateQueries({ queryKey: profileKeys.replyTabs });
    },
  });
}
