import {
  addConversationMember,
  type Conversation,
  createConversation,
  deleteDirectMessage,
  DM_PAGE_SIZE,
  type DirectMessage,
  type DmUser,
  editDirectMessage,
  getConversation,
  getConversations,
  isApiError,
  leaveConversation,
  searchDmUsers,
  sendDirectMessage,
} from '@backspace/api-client';
import { hashKey, type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMe } from '@/hooks/use-me';
import { cacheSession, isCacheSession } from '@/lib/api/cache-session';
import { apiClient } from '@/lib/api/client';
import { conversationKeys, queryKeys } from '@/lib/api/query-keys';
import { useAblyTopic } from '@/lib/realtime/ably';
import {
  addMembersError,
  appendOlderPage,
  conversationTopic,
  DM_MESSAGE_EVENT,
  findDirectConversation,
  flattenPages,
  isMembershipLoss,
  isRefreshCurrent,
  loadedIds,
  maxId,
  mergeRefreshWindow,
  nextCursor,
  normalizeSearchQuery,
  reconcileCursor,
  refreshStep,
  removeFromPages,
  repartitionPages,
  replaceWithWindow,
  sortConversations,
  type ThreadPage,
  toRichText,
  upsertIntoPages,
} from './messages-core';

/** Numeric User.id of the signed-in user (string), used to tell own messages and other members apart. */
export function useMyId(): string | null {
  return useMe().data?.id ?? null;
}

/** The caller's conversations, most recently active first. */
export function useConversationList() {
  return useQuery({
    queryKey: conversationKeys.list,
    queryFn: () => getConversations(apiClient),
    select: sortConversations,
  });
}

/** One thread page: the conversation (members, name) plus a page of messages, newest first. */
export type DmPage = ThreadPage<DirectMessage> & { conversation: Omit<Conversation, 'messages'> };
type Pages = InfiniteData<DmPage, string | undefined>;

/** Cache shape for merged pages: re-chunked to server page size so every loaded message stays reconciled. */
function toPages(pages: readonly DmPage[]): Pages {
  return repartitionPages(pages, DM_PAGE_SIZE);
}

async function fetchPage(conversationId: string, lastId?: string): Promise<DmPage> {
  const { messages = [], ...conversation } = await getConversation(apiClient, conversationId, lastId);
  return { conversation, messages, hasMore: messages.length >= DM_PAGE_SIZE };
}

/** Most pages one refresh fetches to reach cached history before replacing it instead. */
const MAX_REFRESH_PAGES = 5;

interface RefreshWindow { pages: DmPage[]; pageParams: (string | undefined)[]; complete: boolean; reached: boolean }

/** Newest pages, older ones until they reach `snapshotNewestId` (or the thread start, or the page cap). */
async function fetchRefreshWindow(conversationId: string, snapshotNewestId: string | undefined): Promise<RefreshWindow> {
  const pages: DmPage[] = [];
  const pageParams: (string | undefined)[] = [];
  let cursor: string | undefined;
  while (pages.length < MAX_REFRESH_PAGES) {
    const page = await fetchPage(conversationId, cursor);
    pages.push(page);
    pageParams.push(cursor);
    const step = refreshStep(page, snapshotNewestId);
    if ('complete' in step) return { pages, pageParams, complete: true, reached: true };
    if ('reached' in step) return { pages, pageParams, complete: false, reached: true };
    cursor = step.cursor;
  }
  return { pages, pageParams, complete: false, reached: false };
}

/** How often the thread is refreshed while its realtime subscription is unavailable. */
const POLL_INTERVAL_MS = 5_000;
/** Ably only announces new messages; reconcile remote edits and deletes this often. */
const RECONCILE_INTERVAL_MS = 30_000;
/** One older loaded page is re-fetched this often (in rotation) to pick up remote edits and deletes. */
const OLDER_PAGE_RECONCILE_MS = 15_000;

/**
 * A conversation thread for an inverted list: members plus messages newest first; older pages load
 * with `lastId`. Realtime events on `conversation[{id}]` (a content-free notice) and the poll timer
 * refresh the newest pages; older loaded pages are re-fetched one at a time in rotation so remote
 * edits and deletes there show up without re-downloading the whole history each tick.
 */
export function useConversationThread(conversationId: string) {
  const queryClient = useQueryClient();
  const key = useMemo(() => conversationKeys.thread(conversationId), [conversationId]);
  const [signal, setSignal] = useState(0);
  const pending = useRef(false);
  // Newest message id the server has confirmed contiguous with the loaded history. Only server fetches
  // move it (never local sends/edits), so a refresh after a send still reaches back past missed messages.
  // Keyed by conversation so a reused hook instance never carries another thread's boundary.
  const synced = useRef(new Map<string, string>());
  // Set once this screen instance has committed a server fetch of the newest page (and so the current
  // members) to the cache. Cached data from an earlier visit may list stale members, so composing waits.
  const [verifiedId, setVerifiedId] = useState<string | null>(null);
  const markSynced = useCallback((page: DmPage) => {
    const newest = maxId(loadedIds([page]));
    if (newest !== undefined) synced.current.set(conversationId, newest);
    setVerifiedId(conversationId);
  }, [conversationId]);
  const connected = useAblyTopic(conversationTopic(conversationId), DM_MESSAGE_EVENT, () => setSignal((value) => value + 1));

  // Set when a background refresh learns the caller can no longer see this conversation (left or was
  // removed on another device, or it was deleted): the cached private messages are purged and the
  // screen shows the unavailable state instead of a stale thread with a working composer.
  const [lostId, setLostId] = useState<string | null>(null);
  const lost = lostId === conversationId;
  const lostRef = useRef(lost);
  useEffect(() => {
    lostRef.current = lost;
  }, [lost]);
  const onBackgroundError = useCallback((error: Error) => {
    if (!isMembershipLoss(error)) return;
    setLostId(conversationId);
    queryClient.removeQueries({ queryKey: key });
    queryClient.setQueryData<Conversation[]>(conversationKeys.list, (list) => list?.filter((item) => item.id !== conversationId));
    void queryClient.invalidateQueries({ queryKey: conversationKeys.list });
  }, [queryClient, key, conversationId]);

  // Bumped by every completed local send/edit/delete. A background response that started before the
  // bump may predate the mutation on the server, so it is dropped (and a new refresh requested).
  const localVersion = useRef(0);
  const bumpLocalVersion = useCallback(() => {
    localVersion.current += 1;
    // A full TanStack refetch in flight (e.g. after adding members) writes back pages it fetched before
    // this change landed in the cache: queue a refresh so it is reconciled once that refetch settles.
    if (queryClient.isFetching({ queryKey: key })) {
      pending.current = true;
      setSignal((value) => value + 1);
    }
  }, [queryClient, key]);

  // A full TanStack fetch (first load, refetch) only counts once its pages are committed to the cache:
  // until then the screen still shows the previously cached pages (and their member list), and a
  // later-page failure discards the whole result. Manual cache writes (setQueryData) do not count.
  useEffect(() => {
    const cache = queryClient.getQueryCache();
    const hash = hashKey(key);
    return cache.subscribe((event) => {
      if (event.type !== 'updated' || event.query.queryHash !== hash) return;
      const { action } = event;
      if (action.type !== 'success' || action.manual) return;
      const data = action.data as Pages | undefined;
      const first = data?.pages[0];
      if (first) markSynced(first);
    });
  }, [queryClient, key, markSynced]);

  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => fetchPage(conversationId, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => nextCursor(page),
    enabled: !lost,
    staleTime: 0,
    refetchOnWindowFocus: false,
    retry: (count, error) => !(isApiError(error) && error.status >= 400 && error.status < 500) && count < 2,
  });

  // Catch messages sent between the first fetch and attachment (and after reconnects).
  useEffect(() => {
    pending.current = connected || signal > 0;
  }, [connected, signal]);

  // Poll the newest page: fast while realtime is down, slower to reconcile remote edits/deletes.
  useEffect(() => {
    const timer = setInterval(() => setSignal((value) => value + 1), connected ? RECONCILE_INTERVAL_MS : POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [connected]);

  const upsert = useCallback((incoming: DirectMessage[]) => {
    queryClient.setQueryData<Pages>(key, (data) => (data ? toPages(upsertIntoPages(data.pages, incoming)) : data));
  }, [queryClient, key]);

  // Bumped whenever loaded history is restarted from a fresh window: an older-page reconcile that started
  // before may cover a range that is no longer loaded, so its result is dropped.
  const historyEpoch = useRef(0);

  // Load older history. Not TanStack's fetchNextPage: that writes back the pages as they were when it
  // started, undoing sends/edits/deletes that landed meanwhile. The fetched page is merged into the
  // cache as it is when the response arrives instead (dropped if history was restarted meanwhile).
  const [loadingOlder, setLoadingOlder] = useState(false);
  // A failed older page (other than membership loss) is surfaced so the screen can offer a retry.
  const [olderFailed, setOlderFailed] = useState(false);
  const loadingOlderRef = useRef(false);
  const hasOlder = nextCursor(query.data?.pages[query.data.pages.length - 1]) !== undefined;
  const loadOlder = useCallback(() => {
    const data = queryClient.getQueryData<Pages>(key);
    const cursor = nextCursor(data?.pages[data.pages.length - 1]);
    if (lostRef.current || loadingOlderRef.current || cursor === undefined || queryClient.isFetching({ queryKey: key })) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    setOlderFailed(false);
    const original = queryClient.getQueryCache().find({ queryKey: key });
    const epoch = historyEpoch.current;
    fetchPage(conversationId, cursor).then((page) => {
      if (!original || original !== queryClient.getQueryCache().find({ queryKey: key })) return;
      queryClient.setQueryData<Pages>(key, (current) => {
        if (!current || epoch !== historyEpoch.current) return current;
        const merged = appendOlderPage(current.pages, page, cursor);
        return merged ? toPages(merged) : current;
      });
    }).catch((error: Error) => {
      if (isMembershipLoss(error)) onBackgroundError(error);
      else setOlderFailed(true);
    }).finally(() => {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    });
  }, [queryClient, key, conversationId, onBackgroundError]);

  // Reconcile the newest messages without refetching every loaded page. Deletes are judged against the
  // cache snapshot taken before fetching, so messages sent meanwhile are kept.
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    if (lost || refreshing || !pending.current || query.isFetching || !query.data) return;
    pending.current = false;
    setRefreshing(true);
    const original = queryClient.getQueryCache().find({ queryKey: key });
    const snapshot = loadedIds(query.data.pages);
    const version = localVersion.current;
    fetchRefreshWindow(conversationId, synced.current.get(conversationId)).then((result) => {
      if (!original || original !== queryClient.getQueryCache().find({ queryKey: key })) return;
      if (!isRefreshCurrent(version, localVersion.current)) {
        pending.current = true;
        setSignal((value) => value + 1);
        return;
      }
      const conversation = result.pages[0].conversation;
      let committed = false;
      queryClient.setQueryData<Pages>(key, (data) => {
        committed = !!data;
        if (!data) return data;
        if (!result.reached) {
          // Too many new messages to bridge: restart history from the fetched window (no gap).
          historyEpoch.current += 1;
          return toPages(replaceWithWindow(data.pages, result.pages, snapshot));
        }
        const fetched = result.pages.flatMap((page) => page.messages);
        const pages = mergeRefreshWindow(data.pages, fetched, result.complete, snapshot);
        if (pages[0]) pages[0] = { ...pages[0], conversation };
        return toPages(pages);
      });
      // Advance the boundary (and confirm members) only after the refreshed pages are in the cache.
      if (committed) markSynced(result.pages[0]);
    }).catch(onBackgroundError).finally(() => setRefreshing(false));
  }, [lost, refreshing, connected, signal, query.isFetching, query.data, queryClient, key, conversationId, markSynced, onBackgroundError]);

  // Re-fetch one older loaded page per tick (rotating) and reconcile its range: edits replace the cached
  // copies, messages missing from the server response were deleted remotely.
  const olderTurn = useRef(0);
  const refreshingRef = useRef(false);
  useEffect(() => {
    refreshingRef.current = refreshing;
  }, [refreshing]);
  useEffect(() => {
    const timer = setInterval(() => {
      const data = queryClient.getQueryData<Pages>(key);
      if (lostRef.current || !data || data.pages.length < 2 || refreshingRef.current || queryClient.isFetching({ queryKey: key })) return;
      const index = 1 + (olderTurn.current++ % (data.pages.length - 1));
      const boundary = data.pageParams[index];
      if (boundary === undefined) return;
      const original = queryClient.getQueryCache().find({ queryKey: key });
      const snapshot = loadedIds(data.pages);
      const cursor = reconcileCursor(snapshot, boundary);
      const version = localVersion.current;
      const epoch = historyEpoch.current;
      fetchPage(conversationId, cursor).then((page) => {
        if (!original || original !== queryClient.getQueryCache().find({ queryKey: key })) return;
        // A local edit/delete landed meanwhile: skip this turn; the rotation re-checks the page later.
        if (!isRefreshCurrent(version, localVersion.current)) return;
        queryClient.setQueryData<Pages>(key, (current) => {
          // Skip if history was restarted meanwhile (the page's range may no longer be loaded). The merge is
          // by id range, so pages re-chunked meanwhile are still reconciled correctly.
          if (!current || epoch !== historyEpoch.current) return current;
          return toPages(mergeRefreshWindow(current.pages, page.messages, !page.hasMore, snapshot, cursor));
        });
      }).catch(onBackgroundError);
    }, OLDER_PAGE_RECONCILE_MS);
    return () => clearInterval(timer);
  }, [queryClient, key, conversationId, onBackgroundError]);

  // Foreground fetches (first page, refetches) can also learn the caller lost access: purge the cached
  // private messages exactly like a background failure so a later visit cannot show them again.
  const foregroundLoss = query.isError && isMembershipLoss(query.error);
  useEffect(() => {
    if (!foregroundLoss || lost || !query.error) return;
    const error = query.error;
    let active = true;
    // Deferred out of the effect body: the purge updates state (marking the thread lost, which also
    // disables the query so removing its cache entry cannot trigger a refetch loop).
    void Promise.resolve().then(() => {
      if (active) onBackgroundError(error);
    });
    return () => {
      active = false;
    };
  }, [foregroundLoss, lost, query.error, onBackgroundError]);
  const unavailable = lost || foregroundLoss;
  const messages = useMemo(() => (unavailable ? [] : flattenPages(query.data?.pages)), [query.data, unavailable]);
  const conversation = unavailable ? undefined : query.data?.pages[0]?.conversation;
  // Members confirmed by a server fetch during this visit (not just cached from an earlier one).
  const verified = !unavailable && verifiedId === conversationId && !!conversation;

  const send = useMutation({
    mutationFn: (text: string) => sendDirectMessage(apiClient, conversationId, toRichText(text)),
    onSuccess: (message) => {
      bumpLocalVersion();
      upsert([message]);
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list });
    },
    // POST /conversation/{id} answers 404/403 once the caller is no longer a member. (Edit/delete 404s
    // only mean the message is gone, so they do not mark the thread unavailable.)
    onError: onBackgroundError,
  });

  const edit = useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) => editDirectMessage(apiClient, conversationId, id, toRichText(text)),
    onSuccess: (message) => {
      bumpLocalVersion();
      upsert([message]);
      // The edited message may be the inbox preview.
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => deleteDirectMessage(apiClient, conversationId, id).then(() => id),
    onSuccess: (id) => {
      bumpLocalVersion();
      queryClient.setQueryData<Pages>(key, (data) => (data ? toPages(removeFromPages(data.pages, id)) : data));
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list });
    },
  });

  return { query, conversation, messages, unavailable, verified, connected, hasOlder, loadingOlder, olderFailed, loadOlder, send, edit, remove };
}

/** Leaves a conversation (deleted server-side when the caller was its last member). */
export function useLeaveConversation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (conversationId: string) => leaveConversation(apiClient, conversationId),
    onSuccess: (_result, conversationId) => {
      queryClient.setQueryData<Conversation[]>(conversationKeys.list, (list) => list?.filter((item) => item.id !== conversationId));
      queryClient.removeQueries({ queryKey: conversationKeys.thread(conversationId) });
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

/** Debounced GET /search/users results for the picker. */
export function useUserSearch(text: string, delayMs = 300) {
  const query = normalizeSearchQuery(text);
  const [debounced, setDebounced] = useState(query);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query), delayMs);
    return () => clearTimeout(timer);
  }, [query, delayMs]);
  const result = useQuery({
    queryKey: conversationKeys.userSearch(debounced),
    queryFn: () => searchDmUsers(apiClient, debounced),
    enabled: debounced.length > 0,
    staleTime: 60_000,
  });
  return { ...result, query: debounced, settling: query !== debounced };
}

/**
 * Thrown when the signed-in account changed while a multi-request mutation was running. The API client
 * resolves the token per request, so continuing would run the remaining requests as the next account.
 */
export class SessionChangedError extends Error {
  constructor() {
    super('You signed out before this finished.');
    this.name = 'SessionChangedError';
  }
}

function assertSession(session: number): void {
  if (!isCacheSession(session)) throw new SessionChangedError();
}

/** Adds each user by username; returns the usernames that could not be added. Stops if the session changes. */
async function addMembers(conversationId: string, users: readonly DmUser[], session: number): Promise<string[]> {
  const failed: string[] = [];
  for (const user of users) {
    assertSession(session);
    try {
      await addConversationMember(apiClient, conversationId, user);
    } catch {
      failed.push(user.username);
    }
  }
  return failed;
}

export class AddMembersError extends Error {
  constructor(message: string, readonly conversationId: string | null) {
    super(message);
    this.name = 'AddMembersError';
  }
}

/**
 * Opens a conversation with the picked people: an existing 1:1 conversation is reused, otherwise
 * POST /conversation then PUT /conversation/{id}/member for each person (web `newConversation` +
 * `addUserToConversation`). If nobody could be added the empty conversation is left (and so deleted).
 */
export function useStartConversation() {
  const queryClient = useQueryClient();
  const meId = useMyId();
  return useMutation({
    mutationFn: async (users: readonly DmUser[]): Promise<string> => {
      const session = cacheSession();
      if (users.length === 1) {
        // Always read the server's current list (staleTime 0): the cached one may be missing a
        // conversation created since (an invalidated list is not refetched while the inbox is
        // unmounted), and reusing it would start a duplicate 1:1. The cache is only a fallback.
        const list = await queryClient
          .fetchQuery({ queryKey: conversationKeys.list, queryFn: () => getConversations(apiClient), staleTime: 0 })
          .catch(() => queryClient.getQueryData<Conversation[]>(conversationKeys.list));
        assertSession(session);
        const cached = findDirectConversation(list, meId, users[0].id);
        // The cache may be stale (someone else may have been added since): only reuse the thread if the
        // server still says it is exactly the caller and this person.
        if (cached) {
          const current = await getConversation(apiClient, cached.id).catch(() => null);
          assertSession(session);
          if (current && findDirectConversation([current], meId, users[0].id)) return current.id;
        }
      }
      const created = await createConversation(apiClient);
      // On a session change the empty conversation cannot be cleaned up: leaving it now would run as
      // the next account. It is only visible to (and removable by) the account that created it.
      const failed = await addMembers(created.id, users, session);
      if (failed.length === users.length) {
        if (isCacheSession(session)) await leaveConversation(apiClient, created.id).catch(() => undefined);
        throw new AddMembersError(addMembersError(failed) ?? 'Could not start the conversation.', null);
      }
      assertSession(session);
      if (failed.length) throw new AddMembersError(addMembersError(failed) ?? 'Some people could not be added.', created.id);
      return created.id;
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list });
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

/** Adds people to an existing conversation. */
export function useAddConversationMembers(conversationId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (users: readonly DmUser[]) => {
      const failed = await addMembers(conversationId, users, cacheSession());
      const message = addMembersError(failed);
      if (message) throw new AddMembersError(message, conversationId);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: conversationKeys.thread(conversationId) });
      void queryClient.invalidateQueries({ queryKey: conversationKeys.list });
    },
  });
}
