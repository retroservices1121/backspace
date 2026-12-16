import { getRealtimeToken } from '@backspace/api-client';
import * as Ably from 'ably';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { apiClient } from '@/lib/api/client';

/**
 * Shared Ably connection for social realtime (community channels now, DMs later). Mirrors web
 * `lib/ablyClient.ts`: one lazily created client per session, token auth through POST /realtime/token
 * (the server signs a TokenRequest and picks the clientId; the Ably key never ships in the app).
 * `ably` v2 has a React Native build (`react-native` export condition), which Metro resolves.
 */

let client: Ably.Realtime | null = null;
/** Bumped when the client is disposed, so still-mounted subscribers re-attach to the next client. */
let generation = 0;
const listeners = new Set<() => void>();
/** Live `useAblyTopic` subscriptions per topic on the current client; a topic is detached at zero. */
const topicRefs = new Map<string, number>();

/** Ably error code: operation not permitted with the token's capability. */
const CAPABILITY_DENIED = 40160;

function isCapabilityDenied(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { code?: unknown }).code === CAPABILITY_DENIED;
}

function notify() { for (const listener of listeners) listener(); }

/** The shared client, created on first use. Only call while signed in. */
export function getAblyClient(): Ably.Realtime {
  if (client) return client;
  const created = new Ably.Realtime({
    // authCallback (not authUrl) so every token request carries the current Backspace access token,
    // including after a refresh. Errors are reported without request details.
    authCallback: (_params, callback) => {
      getRealtimeToken(apiClient)
        .then((tokenRequest) => callback(null, tokenRequest))
        .catch((error: unknown) => callback(error instanceof Error ? error.message : 'Realtime sign-in failed.', null));
    },
  });
  created.connection.on(() => notify());
  client = created;
  notify();
  return created;
}

/** Closes the connection and forgets the client. Called on sign-out so the next user gets a fresh token. */
export function disposeAblyClient(): void {
  const current = client;
  if (!current) return;
  client = null;
  generation += 1;
  topicRefs.clear();
  try { current.connection.off(); current.close(); } catch { /* already closed */ }
  notify();
}

function subscribeStore(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** True while the shared client is connected; false before first use, while connecting, or after failure. */
export function useAblyConnected(): boolean {
  return useSyncExternalStore(subscribeStore, () => client?.connection.state === 'connected', () => false);
}

function useGeneration(): number {
  return useSyncExternalStore(subscribeStore, () => generation, () => 0);
}

/**
 * Subscribes to `event` on an Ably channel (topic) while mounted. Pass `null` to skip. The handler gets the
 * message `data`; it may change between renders without re-subscribing. Returns true only while
 * this subscription is attached and the shared connection is live.
 */
export function useAblyTopic(topic: string | null, event: string, handler: (data: unknown) => void): boolean {
  const handlerRef = useRef(handler);
  useEffect(() => { handlerRef.current = handler; }, [handler]);
  const gen = useGeneration();
  const connected = useAblyConnected();
  const subscription = useMemo(() => ({ topic, event, gen }), [topic, event, gen]);
  const [attached, setAttached] = useState<typeof subscription | null>(null);

  useEffect(() => {
    const { topic, event } = subscription;
    if (!topic) return;
    const realtime = getAblyClient();
    const channel = realtime.channels.get(topic);
    const listener = (message: Ably.InboundMessage) => handlerRef.current(message.data);
    topicRefs.set(topic, (topicRefs.get(topic) ?? 0) + 1);
    let active = true;
    const syncAttachment = () => {
      if (active) setAttached(channel.state === 'attached' ? subscription : null);
    };
    channel.on(syncAttachment);
    const fail = () => { if (active) setAttached(null); };
    // Token capabilities are scoped per user at mint time (POST /realtime/token), so a topic joined after
    // that (a new DM or community) is denied with 40160 and the channel goes to `failed`. Like web
    // `usePubSub`, re-authorize once (fresh token, fresh capabilities), re-attach, then subscribe again.
    const recover = async () => {
      channel.unsubscribe(event, listener);
      await realtime.auth.authorize();
      if (!active || client !== realtime) return;
      await channel.attach(); // attach() is allowed from `failed`
      if (!active) return;
      await channel.subscribe(event, listener);
      syncAttachment();
    };
    const subscribe = channel.state === 'failed'
      ? recover() // left over from an earlier denied attempt on this topic
      : channel.subscribe(event, listener).then(syncAttachment, (error: unknown) => {
        if (!active || (!isCapabilityDenied(error) && channel.state !== 'failed')) throw error;
        return recover();
      });
    subscribe.catch(fail);
    return () => {
      active = false;
      channel.off(syncAttachment);
      if (client !== realtime) return; // disposed: the connection and its channels are already closed
      try {
        channel.unsubscribe(event, listener);
        const remaining = (topicRefs.get(topic) ?? 1) - 1;
        if (remaining > 0) { topicRefs.set(topic, remaining); return; }
        // Nobody listens any more: detach so a closed screen stops receiving traffic.
        topicRefs.delete(topic);
        channel.detach().catch(() => undefined);
      } catch { /* channel already released */ }
    };
    // `gen` re-subscribes on the new client after a dispose/recreate.
  }, [subscription]);

  return connected && attached === subscription;
}
