import { type Comment, createComment, deleteComment, getComments, likeComment, unlikeComment } from '@backspace/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { type Identified, mapPostInData, withCommentDelta, withCommentLike } from './feed-core';
import { updatePostInCaches } from './post-cache';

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
    mutationFn: (text: string) => createComment(apiClient, { postId, text }),
    onSuccess: async (comment) => {
      const key = queryKeys.comments(postId);
      // An older in-flight GET would overwrite the appended reply when it lands; cancel it, then
      // append and refetch so the thread ends up server-authoritative either way.
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData<Comment[]>(key, (old) => [...(old ?? []).filter((c) => c.id !== comment.id), comment]);
      updatePostInCaches(queryClient, postId, (post) => withCommentDelta(post, 1));
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
    },
  });
}

/** Like / unlike / delete for one reply, optimistic like web `useCommentRow`. */
export function useCommentActions(postId: string) {
  const queryClient = useQueryClient();
  const key = queryKeys.comments(postId);

  async function toggleLike(comment: Comment) {
    const was = comment.likes.length > 0;
    queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, (c) => withCommentLike(c, !was)));
    try {
      const result = await (was ? unlikeComment : likeComment)(apiClient, comment.id);
      queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, (c) => withCommentLike(c, result.mine, result.count)));
    } catch {
      queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, (c) => withCommentLike(c, was)));
    }
  }

  async function remove(comment: Comment) {
    await deleteComment(apiClient, comment.id);
    queryClient.setQueryData<Comment[]>(key, (old) => updateComment(old, comment.id, () => null));
    updatePostInCaches(queryClient, postId, (post) => withCommentDelta(post, -1));
  }

  return { toggleLike, remove };
}
