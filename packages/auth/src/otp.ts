// Emailed one-time sign-in codes.
//
// - 6 digits from crypto.randomInt; only HMAC-SHA256(pepper, email:code) is
//   stored. Compared in constant time.
// - Valid 10 minutes, 5 wrong guesses kill the code, a resend invalidates
//   earlier codes.
// - Send limits: 5 per email per hour, 1 per 30 s per email, 20 per IP per
//   hour. Verify limits: 30 attempts per IP and 15 per email per 15 min.
// - Callers answer the same way whether or not an account exists.

import { createHash, createHmac, randomInt, timingSafeEqual } from 'crypto';
import type { SigningKey } from './keys';

export const OTP_TTL_MS = 10 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LIMITS = {
  sendsPerEmailPerHour: 5,
  minIntervalPerEmailMs: 30 * 1000,
  sendsPerIpPerHour: 20,
  verifyWindowMs: 15 * 60 * 1000,
  verifiesPerIpPerWindow: 30,
  verifiesPerEmailPerWindow: 15,
} as const;

const HOUR_MS = 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Lowercased, trimmed address, or null when it is not a plausible email. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const email = raw.trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** Pepper: AUTH_OTP_PEPPER, else derived from the JWT signing key. */
export function otpPepper(env: Record<string, string | undefined>, key: SigningKey | null): Buffer {
  const explicit = env.AUTH_OTP_PEPPER;
  if (explicit && explicit.trim()) return createHash('sha256').update('backspace-otp:' + explicit.trim()).digest();
  if (!key) throw new Error('No OTP pepper available.');
  const der = key.privateKey.export({ format: 'der', type: 'pkcs8' });
  return createHash('sha256').update('backspace-otp-derived:').update(new Uint8Array(der)).digest();
}

export function hashOtpCode(pepper: Buffer, email: string, code: string): string {
  return createHmac('sha256', new Uint8Array(pepper)).update(`${email}:${code}`).digest('hex');
}

export function otpCodeMatches(pepper: Buffer, email: string, code: string, storedHash: string): boolean {
  const a = Buffer.from(hashOtpCode(pepper, email, code), 'hex');
  const b = Buffer.from(storedHash, 'hex');
  return a.length === b.length && timingSafeEqual(new Uint8Array(a), new Uint8Array(b));
}

export type OtpRecord = { id: string; codeHash: string; attempts: number; expiresAt: Date };

export interface OtpStore {
  countSendsByEmailSince(email: string, since: Date): Promise<number>;
  latestSendAtByEmail(email: string): Promise<Date | null>;
  countSendsByIpSince(ip: string, since: Date): Promise<number>;
  /** Expires every unconsumed, unexpired code for the email. */
  invalidateActiveCodes(email: string, now: Date): Promise<void>;
  createCode(data: { email: string; codeHash: string; expiresAt: Date; ip: string | null; now: Date }): Promise<void>;
  /** Newest unconsumed, unexpired code for the email. */
  findActiveCode(email: string, now: Date): Promise<OtpRecord | null>;
  /** Increments and returns the new attempt count. */
  incrementAttempts(id: string): Promise<number>;
  /** Atomically marks consumed iff not yet consumed. */
  consumeCode(id: string, now: Date): Promise<boolean>;
  countRateEventsSince(key: string, since: Date): Promise<number>;
  recordRateEvent(key: string, now: Date): Promise<void>;
}

export type StartOtpResult =
  | { ok: true; code: string; expiresAt: Date }
  | { ok: false; reason: 'invalid_email' }
  | { ok: false; reason: 'rate_limited'; retryAfterSeconds: number };

export async function startEmailOtp(
  store: OtpStore,
  input: { email: unknown; ip: string | null; pepper: Buffer; now?: Date },
): Promise<StartOtpResult> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, reason: 'invalid_email' };

  const latest = await store.latestSendAtByEmail(email);
  if (latest && now.getTime() - latest.getTime() < OTP_LIMITS.minIntervalPerEmailMs) {
    const wait = Math.ceil((OTP_LIMITS.minIntervalPerEmailMs - (now.getTime() - latest.getTime())) / 1000);
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: Math.max(1, wait) };
  }
  const hourAgo = new Date(now.getTime() - HOUR_MS);
  if ((await store.countSendsByEmailSince(email, hourAgo)) >= OTP_LIMITS.sendsPerEmailPerHour) {
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: 3600 };
  }
  if (input.ip && (await store.countSendsByIpSince(input.ip, hourAgo)) >= OTP_LIMITS.sendsPerIpPerHour) {
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: 3600 };
  }

  const code = generateOtpCode();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);
  await store.invalidateActiveCodes(email, now);
  await store.createCode({ email, codeHash: hashOtpCode(input.pepper, email, code), expiresAt, ip: input.ip, now });
  return { ok: true, code, expiresAt };
}

export type VerifyOtpResult =
  | { ok: true; email: string }
  | { ok: false; reason: 'invalid_code' }
  | { ok: false; reason: 'rate_limited'; retryAfterSeconds: number };

export async function verifyEmailOtp(
  store: OtpStore,
  input: { email: unknown; code: unknown; ip: string | null; pepper: Buffer; now?: Date },
): Promise<VerifyOtpResult> {
  const now = input.now ?? new Date();
  const email = normalizeEmail(input.email);
  if (!email) return { ok: false, reason: 'invalid_code' };

  const since = new Date(now.getTime() - OTP_LIMITS.verifyWindowMs);
  const ipKey = input.ip ? `otp-verify-ip:${input.ip}` : null;
  const emailKey = `otp-verify-email:${email}`;
  if (ipKey && (await store.countRateEventsSince(ipKey, since)) >= OTP_LIMITS.verifiesPerIpPerWindow) {
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: OTP_LIMITS.verifyWindowMs / 1000 };
  }
  if ((await store.countRateEventsSince(emailKey, since)) >= OTP_LIMITS.verifiesPerEmailPerWindow) {
    return { ok: false, reason: 'rate_limited', retryAfterSeconds: OTP_LIMITS.verifyWindowMs / 1000 };
  }
  if (ipKey) await store.recordRateEvent(ipKey, now);
  await store.recordRateEvent(emailKey, now);

  const code = typeof input.code === 'string' ? input.code.replace(/\s+/g, '') : '';
  if (!/^\d{6}$/.test(code)) return { ok: false, reason: 'invalid_code' };

  const active = await store.findActiveCode(email, now);
  if (!active) return { ok: false, reason: 'invalid_code' };
  if (active.attempts >= OTP_MAX_ATTEMPTS) {
    await store.invalidateActiveCodes(email, now);
    return { ok: false, reason: 'invalid_code' };
  }
  if (!otpCodeMatches(input.pepper, email, code, active.codeHash)) {
    const attempts = await store.incrementAttempts(active.id);
    if (attempts >= OTP_MAX_ATTEMPTS) await store.invalidateActiveCodes(email, now);
    return { ok: false, reason: 'invalid_code' };
  }
  if (!(await store.consumeCode(active.id, now))) return { ok: false, reason: 'invalid_code' };
  return { ok: true, email };
}
