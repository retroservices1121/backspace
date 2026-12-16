import { CHANNEL_MESSAGES_PAGE_SIZE, type ChannelMessage, deleteChannelMessage, editChannelMessage, getChannelMessages, isApiError, sendChannelMessage } from '@backspace/api-client';
import { type InfiniteData, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { communityKeys } from '@/lib/api/query-keys';
import { useAblyTopic } from '@/lib/realtime/ably';
import { CHANNEL_MESSAGE_EVENT, channelTopic, fetchUntilCached, flattenMessages, type MessagePage, nextMessageCursor, removeMessage, toRichText, upsertMessages } from './community-core';

function isDenied(error: unknown): boolean {
  return isApiError(error) && error.status === 403;
}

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
  // A 403 on a read means access was revoked: drop the cached history at once (not after the membership refetch)
  // and stop fetching this room until the screen is reopened.
  const [deniedChannel, setDeniedChannel] = useState<string | null>(null);
  const denied = deniedChannel === channelId;
  const connected = useAblyTopic(enabled && !denied ? channelTopic(channelUuid) : null, CHANNEL_MESSAGE_EVENT, () => {
    setSignal((value) => value + 1);
  });

  const forgetHistory = useCallback(() => {
    void queryClient.cancelQueries({ queryKey: key, exact: true });
    queryClient.setQueryData<Pages>(key, (data) => data ? { pages: [{ messages: [], hasMore: false }], pageParams: [undefined] } : data);
    void queryClient.invalidateQueries({ queryKey: communityKeys.mine }, { cancelRefetch: false });
  }, [queryClient, key]);
  const refreshDeniedAccess = useCallback((error: unknown) => {
    if (!isDenied(error)) return;
    setDeniedChannel(channelId);
    forgetHistory();
  }, [channelId, forgetHistory]);
  const active = enabled && !denied;

  // A 403 on a write only proves write access was lost: keep the history visible, disable the composer,
  // and re-check access. If reading was revoked too, the message refetch 403s and the room is hidden.
  const [writeDeniedChannel, setWriteDeniedChannel] = useState<string | null>(null);
  const writeDenied = writeDeniedChannel === channelId;
  const onWriteError = useCallback((error: unknown) => {
    if (!isDenied(error)) return;
    setWriteDeniedChannel(channelId);
    void queryClient.invalidateQueries({ queryKey: communityKeys.mine }, { cancelRefetch: false });
    void queryClient.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
  }, [channelId, queryClient, key]);

  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: async ({ pageParam }) => {
      const messages = await getChannelMessages(apiClient, channelId, pageParam);
      return { messages, hasMore: messages.length >= CHANNEL_MESSAGES_PAGE_SIZE };
    },
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => nextMessageCursor(page),
    enabled: active,
    staleTime: 0,
    refetchInterval: connected ? RECONCILE_INTERVAL_MS : POLL_INTERVAL_MS,
  });

  // A denied page fetch: hide the history in this render (state sync during render), clear the cache after.
  const fetchDenied = isDenied(query.error);
  if (fetchDenied && !denied) setDeniedChannel(channelId);
  useEffect(() => {
    if (fetchDenied) forgetHistory();
  }, [fetchDenied, forgetHistory]);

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
    if (!active || refreshing || !pending.current || query.isFetching || !query.data) return;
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
  }, [active, refreshing, connected, signal, query.isFetching, query.data, queryClient, key, channelId, upsert, refreshDeniedAccess]);

  const messages = useMemo(() => denied ? [] : flattenMessages(query.data?.pages.map((page) => page.messages)), [denied, query.data]);

  const send = useMutation({
    onError: (error) => onWriteError(error),
    mutationFn: (text: string) => sendChannelMessage(apiClient, channelUuid, { communityUuid, text: toRichText(text) }),
    onSuccess: (message) => upsert([message]),
  });

  const edit = useMutation({
    onError: (error) => onWriteError(error),
    mutationFn: ({ uuid, text }: { uuid: string; text: string }) => editChannelMessage(apiClient, uuid, toRichText(text)),
    onSuccess: (message) => upsert([message]),
  });

  const remove = useMutation({
    onError: (error) => onWriteError(error),
    mutationFn: (uuid: string) => deleteChannelMessage(apiClient, uuid).then(() => uuid),
    onSuccess: (uuid) => {
      queryClient.setQueryData<Pages>(key, (data) => data ? { ...data, pages: removeMessage(data.pages, uuid) } : data);
    },
  });

  return { query, messages, connected, denied, writeDenied, send, edit, remove };
}
