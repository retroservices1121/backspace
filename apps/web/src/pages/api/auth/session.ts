// GET /api/auth/session — the signed-in principal and whether a Backspace
// User row exists yet (false → onboarding).

import prisma from '@src/api2/prisma';
import { applyAuthCors, hasProfile, signingKeyOr503 } from '@src/lib/auth/server';
import { principalEmail } from '@src/lib/auth/store';
import createHandler, { requireAuthMiddleware } from '@src/lib/nextconnect';

const handler = createHandler({ logRequestBody: false });

handler.options((req, res) => { applyAuthCors(req, res); });

handler.use((_req, res, next) => {
  if (signingKeyOr503(res)) next();
}).use(requireAuthMiddleware).get(async (req, res) => {
  applyAuthCors(req, res);
  res.setHeader('Cache-Control', 'private, no-store');
  const providers = await prisma.authIdentity.findMany({
    where: { principalId: req.authId },
    select: { provider: true },
  });
  res.json({
    principal: { id: req.authId, email: await principalEmail(req.authId) },
    hasProfile: await hasProfile(req.authId),
    providers: Array.from(new Set(providers.map((p) => p.provider))),
  });
});

export default handler;
