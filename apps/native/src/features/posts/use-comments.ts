import { type Comment, createComment, deleteComment, getComments, likeComment, unlikeComment, updateComment as patchComment } from '@backspace/api-client';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { profileKeys } from '@/features/profiles/query-keys';
import { cacheSession, isCacheSession } from '@/lib/api/cache-session';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { type Identified, mapPostInData, withCommentDelta, withCommentLike } from './feed-core';
import { updatePostInCaches } from './post-cache';

/**
 * After a reply is created or deleted: profile Replies tabs (and the profile thread's reply list) hold
 * Comment rows outside `['comments']`, so refetch them too or they go stale.
 */
function invalidateReplyLists(queryClient: QueryClient, postId: string) {
  void queryClient.invalidateQueries({ queryKey: profileKeys.replyTabs });
  void queryClient.invalidateQueries({ queryKey: profileKeys.threadReplies(postId), exact: true });
}

/** A post's replies (GET /comments?postId=), oldest first. */
export function useComments(postId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.comments(postId ?? ''),
    queryFn: () => getComments(apiClient, postId ?? ''),
    enabled: Boolean(postId),
    staleTime: 15_000,
  });
}

function updateComment(list: Comment[] | undefined, id: string, fn: (comment: Comment) => Comment | null): Comment[] | undefined {
  return mapPostInData(list, id, fn as unknown as (item: Identified) => Identified | null) as Comment[] | undefined;
}

/** Posts a reply, appends it to the thread and bumps the post's reply count everywhere. */
export function useCreateComment(postId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    // The cache session is captured when the request starts: a reply that lands after sign-out must not
    // repopulate the cleared cache (this callback runs even after the screen unmounts).
    mutationFn: async (text: string) => {
      const session = cacheSession();
      return { session, comment: await createComment(apiClient, { postId, text }) };
    },
    onSuccess: async ({ session, comment }) => {
      if (!isCacheSession(session)) return;
      const key = queryKeys.comments(postId);
      // An older in-flight GET would overwrite the appended reply when it lands; cancel it, then
      // append and refetch so the thread ends up server-authoritative either way.
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      if (!isCacheSession(session)) return;
      queryClient.setQueryData<Comment[]>(key, (old) => [...(old ?? []).filter((c) => c.id !== comment.id), comment]);
      updatePostInCaches(queryClient, postId, (post) => withCommentDelta(post, 1));
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
      invalidateReplyLists(queryClient, postId);
    },
  });
}

/** Like / unlike / edit / delete for one reply, optimistic like web `useCommentRow`. */
export function useCommentActions(postId: string) {
  const queryClient = useQueryClient();
  const key = queryKeys.comments(postId);
  // One like request per reply at a time (like post toggles): extra taps while one is in flight are
  // ignored, so the shown state always ends at the server's answer.
  const pending = useRef(new Set<string>());

  async function toggleLike(comment: Comment) {
    if (pending.current.has(comment.id)) return;
    pending.current.add(comment.id);
    const session = cacheSession();
    const current = queryClient.getQueryData<Comment[]>(key)?.find((c) => c.id === comment.id) ?? comment;
    const was = current.likes.length > 0;
    // A thread refetch landing mid-request would overwrite the optimistic state; cancel and redo it.
    const wasFetching = queryClient.isFetching({ queryKey: key, exact: true }) > 0;
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    if (isCacheSession(session)) queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, (c) => withCommentLike(c, !was)));
    try {
      const result = await (was ? unlikeComment : likeComment)(apiClient, comment.id);
      if (!isCacheSession(session)) return;
      queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, (c) => withCommentLike(c, result.mine, result.count)));
      // Profile Replies tabs show reply like counts too.
      void queryClient.invalidateQueries({ queryKey: profileKeys.replyTabs });
    } catch {
      if (isCacheSession(session)) queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, (c) => withCommentLike(c, was)));
    } finally {
      pending.current.delete(comment.id);
      if (wasFetching && isCacheSession(session)) void queryClient.invalidateQueries({ queryKey: key, exact: true });
    }
  }

  async function remove(comment: Comment) {
    const session = cacheSession();
    await deleteComment(apiClient, comment.id);
    if (!isCacheSession(session)) return;
    queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, () => null));
    updatePostInCaches(queryClient, postId, (post) => withCommentDelta(post, -1));
    invalidateReplyLists(queryClient, postId);
  }

  /** PATCH /comment?id= (web `useComment.edit`): saves new text and swaps in the server's row. */
  async function edit(comment: Comment, text: string) {
    const session = cacheSession();
    const saved = await patchComment(apiClient, comment.id, text);
    if (!isCacheSession(session)) return;
    await queryClient.cancelQueries({ queryKey: key, exact: true });
    if (!isCacheSession(session)) return;
    queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, (c) => ({ ...c, ...saved })));
    void queryClient.invalidateQueries({ queryKey: profileKeys.replyTabs });
    void queryClient.invalidateQueries({ queryKey: profileKeys.threadReplies(postId), exact: true });
  }

  return { toggleLike, remove, edit };
}
