// POST /api/auth/refresh { refreshToken }   (web: httpOnly cookie + X-Backspace-Client: web)
// Rotates the refresh token and returns a new access token. A replay
// outside the immediate successor grace period revokes the whole session (401).

import { rotateSession } from '@backspace/auth';
import prisma from '@src/api2/prisma';
import {
  applyAuthCors, validateAuthRequest, clearRefreshCookie, clientIp, isWebClient, presentedRefreshToken, sendAuthError, signingKeyOr503,
  tokenResponse, userAgent,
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
    if (!presented) {
      res.status(401).json({ code: 'no_session', error: 'Sign in again.' });
      return;
    }
    const result = await authTransaction(({ sessionStore }) => rotateSession(sessionStore, presented, { ip: clientIp(req), userAgent: userAgent(req) }));
    if ('reason' in result) {
      if (isWebClient(req)) clearRefreshCookie(res);
      res.status(401).json({ code: `session_${result.reason}`, error: 'Your session has ended. Sign in again.' });
      return;
    }
    const principal = await prisma.authPrincipal.findUnique({
      where: { id: result.session.principalId },
      select: { id: true, email: true, emailVerified: true, disabledAt: true },
    });
    if (!principal || principal.disabledAt) {
      await authTransaction(({ sessionStore }) => sessionStore.revokeFamily(result.session.familyId, new Date()));
      if (isWebClient(req)) clearRefreshCookie(res);
      res.status(401).json({ code: 'session_revoked', error: 'Your session has ended. Sign in again.' });
      return;
    }
    res.json(await tokenResponse(req, res, key, result, principal));
  } catch (error) {
    sendAuthError(res, error);
  }
});

export default handler;
