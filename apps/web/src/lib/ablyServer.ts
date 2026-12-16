// Server-side Ably bits: a Rest client signed with the master API
// key for publishing from API routes, plus the token-request signer
// the browser auth flow calls.
//
// Import from API routes only — pulling this in from the browser
// would expose the master key. The split between this file and
// `lib/ably.ts` (helpers) / `lib/ablyClient.ts` (browser client) is
// what enforces that.

import Ably from 'ably';

import { toJsonSafe } from './sendJson';

const KEY = process.env.ABLY_API_KEY;

// ably 1.2's default `Ably.Rest` is callback-based (createTokenRequest
// without a callback throws "callback is not a function"), so use the
// Promise variant everywhere on the server.
let cachedRest: Ably.Types.RestPromise | null = null;

function rest(): Ably.Types.RestPromise {
  if (cachedRest) return cachedRest;
  if (!KEY) {
    throw new Error('ABLY_API_KEY is not configured');
  }
  cachedRest = new Ably.Rest.Promise({ key: KEY });
  return cachedRest;
}

export function ablyLite() {
  function publish(topic: string, payload: unknown, event?: string) {
    const channel = rest().channels.get(topic);
    // Ably JSON-encodes the payload and throws on Prisma bigint ids; send them as strings (like sendJson).
    const message = toJsonSafe(payload);
    if (event) {
      // Publish-and-forget is the usual pattern for post-write fanout,
      // but log async failures instead of leaving an unhandled rejection.
      channel.publish(event, message).catch((err) => console.error('Ably publish failed', err));
    } else {
      channel.publish('message', message).catch((err) => console.error('Ably publish failed', err));
    }
  }
  return { publish };
}

export type AblyCapability = { [resource: string]: Ably.Types.capabilityOp[] };

// Server-issued TokenRequest. Bakes the authenticated user's
// public User.uuid in as `clientId` so the client can't spoof identity. The
// capability is computed per caller by /api/realtime/token (only the
// topics they may read; see buildUserCapability there). Limit stale access to
// five minutes; the browser auto-refreshes via authCallback.
export async function createTokenRequest(clientId: string, capability: AblyCapability) {
  return rest().auth.createTokenRequest({ clientId, capability, ttl: 5 * 60 * 1000 });
}
