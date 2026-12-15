// POST /api/auth/claim — compatibility endpoint.
//
// Accounts from before first-party sign-in ('did:privy:' DIDs, legacy Firebase
// UIDs) are now linked at sign-in time by verified email (see
// resolvePrincipal in @backspace/auth and the 'user.claim_account' audit
// row written by lib/auth/store.ts), without rewriting User.authId. Older
// clients still call this after a null /user/self; it answers whether the
// caller already has a User row.

import { signingKeyOr503 } from '@src/lib/auth/server';
import prisma from '@src/api2/prisma';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

export type ClaimResponse =
  | { claimed: false; alreadyExists: true; userId: string }
  | { claimed: false; reason: 'no_match' };

const handler = createHandler({ logRequestBody: false });

handler.use((_req, res, next) => {
  if (signingKeyOr503(res)) next();
}).use(requireAuthMiddleware).post(async (req, res) => {
  const existing = await prisma.user.findUnique({ where: { authId: req.authId }, select: { id: true } });
  const body: ClaimResponse = existing
    ? { claimed: false, alreadyExists: true, userId: existing.id.toString() }
    : { claimed: false, reason: 'no_match' };
  res.json(body);
});

export default handler;
