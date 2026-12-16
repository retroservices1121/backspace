// POST /api/realtime/token
//
// Mints a short-lived Ably TokenRequest for the authenticated
// client. The verified session decides clientId — the client cannot
// claim a clientId of its choosing.
//
// Capability is scoped to what the caller may read:
//   - conversation[<id>]  for every DM conversation they are a member of
//   - channel[<uuid>]     for every readable channel in communities they
//                         own or belong to (role >= readPermission)
//   - presence:global     presence enter/update + subscribe
// Clients only subscribe; all chat messages are published server-side
// by the API routes with the master key, so no client gets `publish`.
//
// Capabilities are fixed at mint time. When a user joins a conversation
// or community afterwards, the client re-authorizes (hooks/usePubSub.ts
// calls auth.authorize() on a capability error) to pick up the new topic.
//
// The Ably client calls this on every reconnect / token expiry. The
// route is intentionally narrow: GET is rejected so tokens aren't
// fetchable via a stray browser navigation.

import HttpStatus from 'http-status-codes';

import {
  getCallerId,
  getConversationIdsForUser,
  getReadableChannelUuidsForUser,
} from '@src/api2/access';
import { buildChannelTopic, buildSubscriptionChannel, PRESENCE_CHANNEL } from '@src/lib/ably';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { AblyCapability, createTokenRequest } from '@src/lib/ablyServer';

const handler = createHandler();

async function buildUserCapability(userId: bigint | null): Promise<AblyCapability> {
  const capability: AblyCapability = {
    [PRESENCE_CHANNEL]: ['presence', 'subscribe'],
  };
  // No User row yet (mid-onboarding): presence only.
  if (userId === null) return capability;

  const [conversationIds, channelUuids] = await Promise.all([
    getConversationIdsForUser(userId),
    getReadableChannelUuidsForUser(userId),
  ]);
  for (const id of conversationIds) capability[buildSubscriptionChannel(id)] = ['subscribe'];
  for (const uuid of channelUuids) capability[buildChannelTopic(uuid)] = ['subscribe'];
  return capability;
}

handler
  .use(requireAuthMiddleware)
  .post(async (req, res) => {
    if (!req.authId) {
      res.status(HttpStatus.UNAUTHORIZED).end('Not authorized');
      return;
    }
    // clientId is the auth subject (User.authId === req.authId once the
    // User row exists; before onboarding it is still the verified subject).
    const clientId = req.authId;

    try {
      const userId = await getCallerId(req.authId);
      const capability = await buildUserCapability(userId);
      const tokenRequest = await createTokenRequest(clientId, capability);
      res.json(tokenRequest);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('createTokenRequest failed', err);
      res.status(HttpStatus.INTERNAL_SERVER_ERROR).end('Failed to mint token');
    }
  });

export default handler;
