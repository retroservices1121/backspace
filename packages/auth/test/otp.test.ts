import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { generateOtpCode, hashOtpCode, normalizeEmail, OTP_LIMITS, OTP_MAX_ATTEMPTS, OTP_TTL_MS, otpCodeMatches, startEmailOtp, verifyEmailOtp } from '../src';
import { MemoryOtpStore } from './memory-stores';

const pepper = randomBytes(32);
const t0 = new Date('2026-12-01T00:00:00Z');
const at = (ms: number) => new Date(t0.getTime() + ms);

test('codes are 6 digits; only a peppered hash is stored and compared', async () => {
  for (let i = 0; i < 50; i += 1) assert.match(generateOtpCode(), /^\d{6}$/);
  const store = new MemoryOtpStore();
  const started = await startEmailOtp(store, { email: ' Person@Example.COM ', ip: '1.1.1.1', pepper, now: t0 });
  assert.ok(started.ok);
  if (!started.ok) return;
  const row = store.rows[0]!;
  assert.equal(row.email, 'person@example.com');
  assert.notEqual(row.codeHash, started.code);
  assert.equal(row.codeHash, hashOtpCode(pepper, 'person@example.com', started.code));
  assert.equal(otpCodeMatches(randomBytes(32), 'person@example.com', started.code, row.codeHash), false);
  assert.equal(row.expiresAt.getTime(), t0.getTime() + OTP_TTL_MS);
  assert.deepEqual(await verifyEmailOtp(store, { email: 'PERSON@example.com', code: started.code, ip: '1.1.1.1', pepper, now: at(1000) }), { ok: true, email: 'person@example.com' });
  // single use
  assert.deepEqual(await verifyEmailOtp(store, { email: 'person@example.com', code: started.code, ip: '1.1.1.1', pepper, now: at(2000) }), { ok: false, reason: 'invalid_code' });
});

test('codes expire after 10 minutes', async () => {
  const store = new MemoryOtpStore();
  const started = await startEmailOtp(store, { email: 'a@b.co', ip: null, pepper, now: t0 });
  assert.ok(started.ok);
  if (!started.ok) return;
  assert.deepEqual(await verifyEmailOtp(store, { email: 'a@b.co', code: started.code, ip: null, pepper, now: at(OTP_TTL_MS + 1) }), { ok: false, reason: 'invalid_code' });
});

test('five wrong guesses kill the code', async () => {
  const store = new MemoryOtpStore();
  const started = await startEmailOtp(store, { email: 'a@b.co', ip: null, pepper, now: t0 });
  assert.ok(started.ok);
  if (!started.ok) return;
  const wrong = started.code === '000000' ? '111111' : '000000';
  for (let i = 0; i < OTP_MAX_ATTEMPTS; i += 1) {
    assert.deepEqual(await verifyEmailOtp(store, { email: 'a@b.co', code: wrong, ip: null, pepper, now: at(i + 1) }), { ok: false, reason: 'invalid_code' });
  }
  assert.deepEqual(await verifyEmailOtp(store, { email: 'a@b.co', code: started.code, ip: null, pepper, now: at(10) }), { ok: false, reason: 'invalid_code' });
});

test('a resend invalidates the previous code', async () => {
  const store = new MemoryOtpStore();
  const first = await startEmailOtp(store, { email: 'a@b.co', ip: null, pepper, now: t0 });
  const second = await startEmailOtp(store, { email: 'a@b.co', ip: null, pepper, now: at(OTP_LIMITS.minIntervalPerEmailMs) });
  assert.ok(first.ok && second.ok);
  if (!first.ok || !second.ok || first.code === second.code) return;
  assert.deepEqual(await verifyEmailOtp(store, { email: 'a@b.co', code: first.code, ip: null, pepper, now: at(OTP_LIMITS.minIntervalPerEmailMs + 1) }), { ok: false, reason: 'invalid_code' });
  assert.equal((await verifyEmailOtp(store, { email: 'a@b.co', code: second.code, ip: null, pepper, now: at(OTP_LIMITS.minIntervalPerEmailMs + 2) })).ok, true);
});

test('send limits: 30 s per email, 5 per email per hour, 20 per IP per hour', async () => {
  const store = new MemoryOtpStore();
  assert.equal((await startEmailOtp(store, { email: 'a@b.co', ip: '9.9.9.9', pepper, now: t0 })).ok, true);
  const tooSoon = await startEmailOtp(store, { email: 'a@b.co', ip: '9.9.9.9', pepper, now: at(5000) });
  assert.equal(tooSoon.ok, false);
  assert.equal(!tooSoon.ok && tooSoon.reason, 'rate_limited');
  for (let i = 1; i < OTP_LIMITS.sendsPerEmailPerHour; i += 1) {
    assert.equal((await startEmailOtp(store, { email: 'a@b.co', ip: '9.9.9.9', pepper, now: at(i * 31_000) })).ok, true);
  }
  assert.equal((await startEmailOtp(store, { email: 'a@b.co', ip: '9.9.9.9', pepper, now: at(10 * 31_000) })).ok, false);

  const ipStore = new MemoryOtpStore();
  for (let i = 0; i < OTP_LIMITS.sendsPerIpPerHour; i += 1) {
    assert.equal((await startEmailOtp(ipStore, { email: `u${i}@b.co`, ip: '7.7.7.7', pepper, now: at(i) })).ok, true);
  }
  assert.equal((await startEmailOtp(ipStore, { email: 'last@b.co', ip: '7.7.7.7', pepper, now: at(100) })).ok, false);
});

test('verify attempts are limited per IP', async () => {
  const store = new MemoryOtpStore();
  for (let i = 0; i < OTP_LIMITS.verifiesPerIpPerWindow; i += 1) {
    await verifyEmailOtp(store, { email: `u${i}@b.co`, code: '123456', ip: '5.5.5.5', pepper, now: at(i) });
  }
  const blocked = await verifyEmailOtp(store, { email: 'x@b.co', code: '123456', ip: '5.5.5.5', pepper, now: at(1000) });
  assert.equal(!blocked.ok && blocked.reason, 'rate_limited');
});

test('normalizeEmail', () => {
  assert.equal(normalizeEmail('  A@B.Co '), 'a@b.co');
  assert.equal(normalizeEmail('nope'), null);
  assert.equal(normalizeEmail(42), null);
});
