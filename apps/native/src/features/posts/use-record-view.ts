import { type Post, recordPostView } from '@backspace/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { apiClient } from '@/lib/api/client';
import { canReadPost, withViewCount } from './feed-core';
import { updatePostInCaches } from './post-cache';

/** Posts already counted this app session (web dedupes per tab session the same way). */
const viewed = new Set<string>();

/** Records one view per post per session (POST /post/{id}/view) and stores the returned total. */
export function useRecordView() {
  const queryClient = useQueryClient();
  return useCallback((post: Post) => {
    if (!canReadPost(post) || viewed.has(post.id)) return;
    viewed.add(post.id);
    recordPostView(apiClient, post.id)
      .then((viewCount) => updatePostInCaches(queryClient, post.id, (current) => withViewCount(current, viewCount)))
      // Best effort: forget it so a later view can retry.
      .catch(() => { viewed.delete(post.id); });
  }, [queryClient]);
}
