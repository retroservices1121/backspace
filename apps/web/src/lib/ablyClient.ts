// Browser-side Ably client. Token auth via /api/realtime/token —
// the master key never reaches the client, and `clientId` is set
// server-side from the Backspace session, not by the browser.
//
// Single client per page: presence used to need a per-clientId
// connection because the SDK only accepts clientId at construction,
// but with token auth the *server* picks the clientId, so the same
// client can carry presence claims for whoever's signed in.

import Ably from 'ably';

import axios from './axios';

let cached: Ably.Types.RealtimePromise | null = null;

export function ablyClient(): Ably.Types.RealtimePromise {
  if (cached) return cached;
  cached = new Ably.Realtime.Promise({
    // authCallback (not authUrl) so every token request carries a fresh
    // Backspace access token.
    authCallback: (_tokenParams, callback) => {
      if (typeof window === 'undefined') { callback('Realtime is browser-only.', null); return; }
      axios()
        .post('/realtime/token')
        .then(({ data }) => callback(null, data))
        .catch((error) => callback(error instanceof Error ? error.message : String(error), null));
    },
  });
  return cached;
}

export function disposeAblyClient() {
  if (cached) {
    cached.close();
    cached = null;
  }
}
