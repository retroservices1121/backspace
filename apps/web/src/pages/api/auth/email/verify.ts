// POST /api/auth/email/verify { email, code }
// Exchanges a valid code for a session (see LoginResponse in
// lib/auth/server.ts). The verified address links to an existing account
// with the same verified email (lib: resolvePrincipal).

import { resolvePrincipal, verifyEmailOtp } from '@backspace/auth';
import {
  applyAuthCors, clientIp, completeLogin, pepperFor, rateLimited, sendAuthError, signingKeyOr503, userAgent,
} from '@src/lib/auth/server';
import { authTransaction } from '@src/lib/auth/store';
import createHandler from '@src/lib/nextconnect';

const handler = createHandler({ logRequestBody: false });

handler.options((req, res) => { applyAuthCors(req, res); });

handler.post(async (req, res) => {
  applyAuthCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  const key = signingKeyOr503(res);
  if (!key) return;
  try {
    const ip = clientIp(req);
    const result = await authTransaction(({ otpStore }) => verifyEmailOtp(otpStore, {
      email: req.body?.email, code: req.body?.code, ip, pepper: pepperFor(key),
    }));
    if (result.ok === false) {
      // `in` narrowing: apps/web compiles without strictNullChecks.
      if ('retryAfterSeconds' in result) return rateLimited(res, result.retryAfterSeconds);
      res.status(400).json({ code: 'invalid_code', error: 'That code is incorrect or has expired.' });
      return;
    }
    const { principal } = await authTransaction(({ linkStore }) => resolvePrincipal(linkStore({ ip, userAgent: userAgent(req) }), {
      provider: 'email', subject: result.email, email: result.email, emailVerified: true,
    }));
    await completeLogin(req, res, key, principal);
  } catch (error) {
    sendAuthError(res, error);
  }
});

export default handler;
