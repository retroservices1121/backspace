// POST /api/auth/email/verify { email, code }
// Exchanges a valid code for a session (see LoginResponse in
// lib/auth/server.ts). The verified address links to an existing account
// with the same verified email (lib: resolvePrincipal).

import { linkVerifiedEmail, resolvePrincipal, verifyEmailOtp } from '@backspace/auth';
import {
  applyAuthCors, validateAuthRequest, clientIp, completeLogin, emailCodePepper, rateLimited, sendAuthError, signingKeyOr503, userAgent,
} from '@src/lib/auth/server';
import { authTransaction } from '@src/lib/auth/store';
import createHandler from '@src/lib/nextconnect';

const handler = createHandler({ logRequestBody: false });

handler.options((req, res) => { applyAuthCors(req, res); });

handler.post(async (req, res) => {
  applyAuthCors(req, res);
  if (!validateAuthRequest(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  const linkId = req.body?.link === true ? req.authId : undefined;
  if (req.body?.link === true && !linkId) {
    res.status(401).json({ code: 'invalid_session', error: 'Sign in again to link your email.' });
    return;
  }
  const key = signingKeyOr503(res);
  if (!key) return;
  try {
    const ip = clientIp(req);
    const result = await authTransaction(({ otpStore }) => verifyEmailOtp(otpStore, {
      email: req.body?.email, code: req.body?.code, ip, pepper: emailCodePepper(key, linkId),
    }));
    if (result.ok === false) {
      // `in` narrowing: apps/web compiles without strictNullChecks.
      if ('retryAfterSeconds' in result) return rateLimited(res, result.retryAfterSeconds);
      res.status(400).json({ code: 'invalid_code', error: 'That code is incorrect or has expired.' });
      return;
    }
    if (linkId) {
      const principal = await authTransaction(({ linkStore }) =>
        linkVerifiedEmail(linkStore({ ip, userAgent: userAgent(req) }), linkId, result.email));
      if (principal.id !== linkId) {
        await completeLogin(req, res, key, { ...principal, emailVerified: true });
        return;
      }
      res.json({ principal });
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
