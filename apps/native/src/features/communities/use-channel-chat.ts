import { CHANNEL_MESSAGES_PAGE_SIZE, type ChannelMessage, deleteChannelMessage, editChannelMessage, getChannelMessages, isApiError, sendChannelMessage } from '@backspace/api-client';
import { type InfiniteData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { communityKeys } from '@/lib/api/query-keys';
import { useAblyTopic } from '@/lib/realtime/ably';
import { CHANNEL_MESSAGE_EVENT, channelTopic, fetchUntilCached, flattenMessages, type MessagePage, nextMessageCursor, removeMessage, toRichText, upsertMessages } from './community-core';

type Pages = InfiniteData<MessagePage<ChannelMessage>, string | undefined>;

/** How often the room is refreshed while its subscription is unavailable. */
export const POLL_INTERVAL_MS = 5_000;

// Only new messages trigger Ably events. Reconcile loaded pages for remote edits and deletes.
const RECONCILE_INTERVAL_MS = 30_000;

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
 * Ably publishers are untrusted. Coalesce signals during a fetch and refresh from the API once it settles.
 */
export function useChannelChat({ channelId, channelUuid, communityUuid, enabled }: ChatTarget) {
  const queryClient = useQueryClient();
  const key = useMemo(() => communityKeys.messages(channelId), [channelId]);
  const [signal, setSignal] = useState(0);
  const pending = useRef(false);
  const connected = useAblyTopic(enabled ? channelTopic(channelUuid) : null, CHANNEL_MESSAGE_EVENT, () => {
    setSignal((value) => value + 1);
  });

  const refreshDeniedAccess = useCallback((error: unknown) => {
    if (isApiError(error) && error.status === 403) {
      void queryClient.invalidateQueries({ queryKey: communityKeys.mine }, { cancelRefetch: false });
    }
  }, [queryClient]);

  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: async ({ pageParam }) => {
      const messages = await getChannelMessages(apiClient, channelId, pageParam);
      return { messages, hasMore: messages.length >= CHANNEL_MESSAGES_PAGE_SIZE };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => nextMessageCursor(page),
    enabled,
    staleTime: 0,
    refetchInterval: connected ? RECONCILE_INTERVAL_MS : POLL_INTERVAL_MS,
  });

  useEffect(() => {
    refreshDeniedAccess(query.error);
  }, [query.error, refreshDeniedAccess]);

  // Catch messages sent between the initial request and attachment, including after a reconnect.
  useEffect(() => {
    pending.current = connected || signal > 0;
  }, [connected, signal]);

  const upsert = useCallback((incoming: ChannelMessage[]) => {
    queryClient.setQueryData<Pages>(key, (data) => {
      if (!data) return data;
      const updated = upsertMessages(data.pages.map((page) => page.messages), incoming);
      return { ...data, pages: data.pages.map((page, i) => ({ ...page, messages: updated[i] })) };
    });
  }, [queryClient, key]);

  // Merge the newest messages without moving the history cursor or replaying every page. After a long
  // disconnect, walk back until the cache is reached; past the cap, drop the stale history instead of
  // showing it with a hole in between (older pages reload through pagination).
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (!enabled || refreshing || !pending.current || query.isFetching || !query.data) return;
    pending.current = false;
    setRefreshing(true);
    const original = queryClient.getQueryCache().find({ queryKey: key });
    const cached = new Set(query.data.pages.flatMap((page) => page.messages.map((message) => message.uuid)));
    const fetchPage = (lastId?: string) => getChannelMessages(apiClient, channelId, lastId);
    void fetchUntilCached(fetchPage, cached, CHANNEL_MESSAGES_PAGE_SIZE).then(({ messages: latest, connected: bridged, hasMore }) => {
      if (!original || original !== queryClient.getQueryCache().find({ queryKey: key })) return;
      if (bridged) upsert(latest);
      else queryClient.setQueryData<Pages>(key, { pages: [{ messages: flattenMessages([latest]), hasMore }], pageParams: [undefined] });
    }).catch(refreshDeniedAccess).finally(() => setRefreshing(false));
  }, [enabled, refreshing, connected, signal, query.isFetching, query.data, queryClient, key, channelId, upsert, refreshDeniedAccess]);

  const messages = useMemo(() => flattenMessages(query.data?.pages.map((page) => page.messages)), [query.data]);

  const send = useMutation({
    onError: (error) => refreshDeniedAccess(error),
    mutationFn: (text: string) => sendChannelMessage(apiClient, channelUuid, { communityUuid, text: toRichText(text) }),
    onSuccess: (message) => upsert([message]),
  });

  const edit = useMutation({
    onError: (error) => refreshDeniedAccess(error),
    mutationFn: ({ uuid, text }: { uuid: string; text: string }) => editChannelMessage(apiClient, uuid, toRichText(text)),
    onSuccess: (message) => upsert([message]),
  });

  const remove = useMutation({
    onError: (error) => refreshDeniedAccess(error),
    mutationFn: (uuid: string) => deleteChannelMessage(apiClient, uuid).then(() => uuid),
    onSuccess: (uuid) => {
      queryClient.setQueryData<Pages>(key, (data) => data ? { ...data, pages: removeMessage(data.pages, uuid) } : data);
    },
  });

  return { query, messages, connected, send, edit, remove };
}
