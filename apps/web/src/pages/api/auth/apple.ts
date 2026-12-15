// POST /api/auth/apple { identityToken, nonce }
// `nonce` is the RAW nonce; the client gave sha256(nonce) to Apple.
// Apple only includes the email on the first authorization; later sign-ins
// resolve through the stored identity.

import { appleAudiencesFromEnv, resolvePrincipal, verifyAppleIdentityToken } from '@backspace/auth';
import {
  applyAuthCors, validateAuthRequest, clientIp, completeLogin, sendAuthError, signingKeyOr503, userAgent,
} from '@src/lib/auth/server';
import { authTransaction } from '@src/lib/auth/store';
import createHandler from '@src/lib/nextconnect';

const handler = createHandler({ logRequestBody: false });

handler.options((req, res) => { applyAuthCors(req, res); });

handler.post(async (req, res) => {
  applyAuthCors(req, res);
  if (!validateAuthRequest(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  const key = signingKeyOr503(res);
  if (!key) return;
  try {
    const identity = await verifyAppleIdentityToken(req.body?.identityToken, {
      audiences: appleAudiencesFromEnv(),
      rawNonce: req.body?.nonce,
    });
    const { principal } = await authTransaction(({ linkStore }) => resolvePrincipal(linkStore({ ip: clientIp(req), userAgent: userAgent(req) }), identity));
    await completeLogin(req, res, key, principal);
  } catch (error) {
    sendAuthError(res, error);
  }
});

export default handler;
