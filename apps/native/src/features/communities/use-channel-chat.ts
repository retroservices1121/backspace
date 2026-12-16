import { CHANNEL_MESSAGES_PAGE_SIZE, type ChannelMessage, channelMessageSchema, deleteChannelMessage, editChannelMessage, getChannelMessages, sendChannelMessage } from '@backspace/api-client';
import { type InfiniteData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { AppState } from 'react-native';
import { apiClient } from '@/lib/api/client';
import { communityKeys } from '@/lib/api/query-keys';
import { useAblyConnected, useAblyTopic } from '@/lib/realtime/ably';
import { CHANNEL_MESSAGE_EVENT, channelTopic, flattenMessages, nextLastId, removeMessage, toRichText, upsertMessages } from './community-core';

type Pages = InfiniteData<ChannelMessage[], string | undefined>;

/** How often the newest page is re-fetched while the realtime connection is down. */
export const POLL_INTERVAL_MS = 5_000;

interface ChatTarget {
  /** Numeric channel id (GET /messages/{id}). */
  channelId: string;
  /** Channel uuid (POST /messages/{uuid}, Ably topic). */
  channelUuid: string;
  communityUuid: string;
  /** False for locked rooms: nothing is fetched or subscribed. */
  enabled: boolean;
}

/**
 * Messages of one community channel, newest first, for an inverted list. Older pages load with `lastId`.
 * New messages arrive over Ably (`channel[{uuid}]`, event `message`, as web `useChannelChat`); while the
 * realtime connection is down the newest page is polled instead. Edits and deletes are not published by
 * the server, so they update the cache only after the caller's own action.
 */
export function useChannelChat({ channelId, channelUuid, communityUuid, enabled }: ChatTarget) {
  const queryClient = useQueryClient();
  const key = useMemo(() => communityKeys.messages(channelId), [channelId]);

  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => getChannelMessages(apiClient, channelId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => nextLastId(lastPage, CHANNEL_MESSAGES_PAGE_SIZE),
    enabled,
    // Realtime and polling keep the cache current; refetching every loaded page on focus is wasteful.
    staleTime: Infinity,
  });

  const upsert = useCallback((incoming: ChannelMessage[]) => {
    queryClient.setQueryData<Pages>(key, (data) => data ? { ...data, pages: upsertMessages(data.pages, incoming) } : data);
  }, [queryClient, key]);

  const onRealtime = useCallback((data: unknown) => {
    const parsed = channelMessageSchema.safeParse(data);
    if (parsed.success) upsert([parsed.data]);
    else queryClient.invalidateQueries({ queryKey: key, refetchType: 'active' }).catch(() => undefined);
  }, [upsert, queryClient, key]);

  useAblyTopic(enabled ? channelTopic(channelUuid) : null, CHANNEL_MESSAGE_EVENT, onRealtime);
  const connected = useAblyConnected();

  // Polling fallback: only the newest page, merged into the cache, while realtime is unavailable.
  useEffect(() => {
    if (!enabled || connected) return;
    let cancelled = false;
    const tick = () => {
      if (AppState.currentState !== 'active') return;
      getChannelMessages(apiClient, channelId).then((latest) => { if (!cancelled) upsert(latest); }).catch(() => undefined);
    };
    const timer = setInterval(tick, POLL_INTERVAL_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [enabled, connected, channelId, upsert]);

  const messages = useMemo(() => flattenMessages(query.data?.pages), [query.data]);

  const send = useMutation({
    mutationFn: (text: string) => sendChannelMessage(apiClient, channelUuid, { communityUuid, text: toRichText(text) }),
    onSuccess: (message) => upsert([message]),
  });

  const edit = useMutation({
    mutationFn: ({ uuid, text }: { uuid: string; text: string }) => editChannelMessage(apiClient, uuid, toRichText(text)),
    onSuccess: (message) => upsert([message]),
  });

  const remove = useMutation({
    mutationFn: (uuid: string) => deleteChannelMessage(apiClient, uuid).then(() => uuid),
    onSuccess: (uuid) => {
      queryClient.setQueryData<Pages>(key, (data) => data ? { ...data, pages: removeMessage(data.pages, uuid) } : data);
    },
  });

  return { query, messages, connected, send, edit, remove };
}
