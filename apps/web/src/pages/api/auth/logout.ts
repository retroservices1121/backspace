// POST /api/auth/logout { refreshToken? }
// Revokes the session family of the presented refresh token (body, or the
// web cookie), else the family named by the bearer access token's `sid`.
// Unknown sessions also return 200 when auth is configured.

import { revokeSessionByToken, verifyAccessToken } from '@backspace/auth';
import {
  applyAuthCors, validateAuthRequest, clearRefreshCookie, forgetSession, isWebClient, presentedRefreshToken, sendAuthError, signingKeyOr503,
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
    const presented = presentedRefreshToken(req);
    if (presented) await authTransaction(({ sessionStore }) => revokeSessionByToken(sessionStore, presented));
    const auth = req.headers.authorization;
    if (auth?.startsWith('Bearer ')) {
      // Only ignore invalid/expired tokens. Database failures must reach the caller.
      const claims = await verifyAccessToken(auth.slice(7), key.publicKey).catch(() => null);
      if (claims) {
        await authTransaction(({ sessionStore }) => sessionStore.revokeFamily(claims.sid, new Date()));
        forgetSession(claims.sub, claims.sid);
      }
    }
    if (isWebClient(req)) clearRefreshCookie(res);
    res.json({ ok: true });
  } catch (error) {
    sendAuthError(res, error);
  }
});

export default handler;
