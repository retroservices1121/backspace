// POST /api/auth/email/start { email }
// Sends a 6-digit sign-in code. Answers the same way whether or not an
// account exists for the address. 429 when rate limited, 503 when auth or
// email delivery is not configured (the code is never logged in production).

import { emailSenderFromEnv, OTP_TTL_MS, signInCodeEmail, startEmailOtp } from '@backspace/auth';
import {
  applyAuthCors, validateAuthRequest, clientIp, emailCodePepper, rateLimited, sendAuthError, signingKeyOr503,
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
  const sender = emailSenderFromEnv();
  if (!sender) {
    res.status(503).json({ code: 'email_not_configured', error: 'Email sign-in is temporarily unavailable.' });
    return;
  }
  try {
    const result = await authTransaction(({ otpStore }) => startEmailOtp(otpStore, { email: req.body?.email, ip: clientIp(req), pepper: emailCodePepper(key, linkId) }));
    if (result.ok === false) {
      // `in` narrowing: apps/web compiles without strictNullChecks.
      if ('retryAfterSeconds' in result) return rateLimited(res, result.retryAfterSeconds);
      res.status(400).json({ code: 'invalid_email', error: 'Enter a valid email address.' });
      return;
    }
    const to = String(req.body.email).trim().toLowerCase();
    try {
      await sender.send(signInCodeEmail(to, result.code, Math.round(OTP_TTL_MS / 60000)));
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('auth: sign-in email failed', (error as Error)?.message);
      res.status(502).json({ code: 'email_failed', error: 'We could not send the code. Try again.' });
      return;
    }
    res.json({ ok: true, expiresAt: result.expiresAt.toISOString() });
  } catch (error) {
    sendAuthError(res, error);
  }
});

export default handler;
