// POST /api/realtime/token
//
// Mints a short-lived Ably TokenRequest for the authenticated
// client. The verified session decides clientId — the client cannot
// claim a clientId of its choosing. clientId is the caller's public
// User.uuid (never the raw authId, which every presence subscriber would
// see). Callers without a User row (mid-onboarding) get 403: they have
// no conversations or communities yet, and minting them an anonymous
// token would force an Ably clientId change after onboarding. The
// Ably client simply retries the token request once onboarding is done.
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

import prisma from '@src/api2/prisma';
import {
  getConversationIdsForUser,
  getReadableChannelUuidsForUser,
} from '@src/api2/access';
import { buildChannelTopic, buildSubscriptionChannel, PRESENCE_CHANNEL } from '@src/lib/ably';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';
import { AblyCapability, createTokenRequest } from '@src/lib/ablyServer';

const handler = createHandler();

async function buildUserCapability(userId: bigint): Promise<AblyCapability> {
  const capability: AblyCapability = {
    [PRESENCE_CHANNEL]: ['presence', 'subscribe'],
  };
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
    try {
      const me = await prisma.user.findUnique({
        where: { authId: req.authId },
        select: { id: true, uuid: true },
      });
      if (!me) {
        res.status(HttpStatus.FORBIDDEN).end('Complete onboarding first');
        return;
      }
      const capability = await buildUserCapability(me.id);
      // Public opaque id: presence maps are keyed by User.uuid.
      const tokenRequest = await createTokenRequest(me.uuid, capability);
      res.json(tokenRequest);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('createTokenRequest failed', err);
      res.status(HttpStatus.INTERNAL_SERVER_ERROR).end('Failed to mint token');
    }
  });

export default handler;
