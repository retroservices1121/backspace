import { bookmarkPost, deletePost, type Post, repostPost, setPostLike, unbookmarkPost, unrepostPost } from '@backspace/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { Alert, Platform, Share } from 'react-native';
import { useViewer } from '@/hooks/use-viewer';
import { cacheSession, isCacheSession } from '@/lib/api/cache-session';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { isMine, withToggle } from './feed-core';
import { cancelPostFetches, refetchCancelled, updatePostInCaches } from './post-cache';

/** Public link for a post (same host the app's universal links use). */
export function postShareUrl(uuid: string): string {
  return `https://backspace.to/post/${uuid}`;
}

type Toggle = 'likes' | 'reposts' | 'bookmarks';

/**
 * Like / repost / bookmark / share / delete for one post, mirroring web `usePost`: optimistic updates to
 * every cached copy, reconciled with the server's `{count, mine}` answer and rolled back on failure.
 */
export function usePostActions(post: Post) {
  const queryClient = useQueryClient();
  const viewer = useViewer();
  const pending = useRef(new Set<Toggle>());
  const isAuthor = Boolean(viewer?.id && viewer.id === (post.authorId ?? post.author.id));

  async function toggle(kind: Toggle) {
    if (pending.current.has(kind)) return;
    pending.current.add(kind);
    const session = cacheSession();
    // After sign-out the cache belongs to nobody: late answers from this request are dropped.
    const update = (fn: (current: Post) => Post | null) => { if (isCacheSession(session)) updatePostInCaches(queryClient, post.id, fn); };
    const was = isMine(post, kind);
    const next = !was;
    const cancelled = await cancelPostFetches(queryClient, post.id);
    update((current) => withToggle(current, kind, next));
    try {
      if (kind === 'likes') {
        await setPostLike(apiClient, { postId: post.id, like: next });
        // Likes return no count. Reapply against any refetched rows before reconciling.
        if (!isCacheSession(session)) return;
        update((current) => withToggle(current, kind, next));
        void queryClient.invalidateQueries({ queryKey: queryKeys.posts });
      } else {
        const call = kind === 'reposts' ? (next ? repostPost : unrepostPost) : (next ? bookmarkPost : unbookmarkPost);
        const result = await call(apiClient, post.id);
        if (!isCacheSession(session)) return;
        update((current) => withToggle(current, kind, result.mine, result.count));
        if (kind === 'bookmarks') queryClient.invalidateQueries({ queryKey: queryKeys.bookmarks });
      }
    } catch {
      update((current) => withToggle(current, kind, was));
    } finally {
      pending.current.delete(kind);
      if (isCacheSession(session)) refetchCancelled(queryClient, cancelled);
    }
  }

  async function share() {
    const url = postShareUrl(post.uuid);
    try {
      await Share.share(Platform.OS === 'ios' ? { url } : { message: url });
    } catch {
      // Dismissed or unavailable: nothing to do.
    }
  }

  function confirmDelete(onDeleted?: () => void) {
    Alert.alert('Delete post?', 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const session = cacheSession();
          try {
            await deletePost(apiClient, post.id);
            if (!isCacheSession(session)) return;
            updatePostInCaches(queryClient, post.id, () => null);
            // Refill shortened pages so a local deletion cannot signal end of feed.
            void queryClient.invalidateQueries({ queryKey: queryKeys.feeds });
            onDeleted?.();
          } catch (error) {
            Alert.alert('Could not delete post', error instanceof Error ? error.message : 'Try again.');
          }
        },
      },
    ]);
  }

  return {
    isAuthor,
    liked: isMine(post, 'likes'),
    reposted: isMine(post, 'reposts'),
    bookmarked: isMine(post, 'bookmarks'),
    toggleLike: () => toggle('likes'),
    toggleRepost: () => toggle('reposts'),
    toggleBookmark: () => toggle('bookmarks'),
    share,
    confirmDelete,
  };
}
