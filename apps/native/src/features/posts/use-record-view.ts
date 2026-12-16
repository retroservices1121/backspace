import { type Post, recordPostView, type SelfResponse } from '@backspace/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { cacheSession, isCacheSession } from '@/lib/api/cache-session';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';
import { canReadPost, withViewCount } from './feed-core';
import { updatePostInCaches } from './post-cache';

/** Posts already counted this app session (web dedupes per tab session the same way). */
const viewed = new Set<string>();

/** Records one view per viewer and post per session (POST /post/{id}/view) and stores the returned total. */
export function useRecordView() {
  const queryClient = useQueryClient();
  return useCallback((post: Post) => {
    const viewerUuid = queryClient.getQueryData<SelfResponse | null>(queryKeys.me)?.uuid;
    if (!viewerUuid || !canReadPost(post)) return;
    const key = `${viewerUuid}:${post.id}`;
    if (viewed.has(key)) return;
    viewed.add(key);
    const session = cacheSession();
    recordPostView(apiClient, post.id)
      .then((viewCount) => isCacheSession(session) && updatePostInCaches(queryClient, post.id, (current) => withViewCount(current, viewCount)))
      // Best effort: forget it so a later view can retry.
      .catch(() => { viewed.delete(key); });
  }, [queryClient]);
}
