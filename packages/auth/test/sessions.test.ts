import assert from 'node:assert/strict';
import test from 'node:test';
import { hashRefreshToken, REFRESH_TOKEN_TTL_MS, revokeSessionByToken, rotateSession, startSession } from '../src';
import { MemorySessionStore } from './memory-stores';

test('stores only the SHA-256 hash of the refresh token', async () => {
  const store = new MemorySessionStore();
  const { session, refreshToken } = await startSession(store, 'bs_1');
  assert.equal(session.familyId, session.id);
  assert.equal(session.refreshTokenHash, hashRefreshToken(refreshToken));
  assert.ok(![...store.rows.values()].some((r) => JSON.stringify(r).includes(refreshToken)));
});

test('rotation issues a new token in the same family with a sliding 30-day expiry', async () => {
  const store = new MemorySessionStore();
  const t0 = new Date('2026-12-01T00:00:00Z');
  const first = await startSession(store, 'bs_1', {}, t0);
  const t1 = new Date(t0.getTime() + 5 * 24 * 3600 * 1000);
  const rotated = await rotateSession(store, first.refreshToken, {}, t1);
  assert.ok(rotated.ok);
  if (!rotated.ok) return;
  assert.notEqual(rotated.refreshToken, first.refreshToken);
  assert.equal(rotated.session.familyId, first.session.familyId);
  assert.equal(rotated.session.expiresAt.getTime(), t1.getTime() + REFRESH_TOKEN_TTL_MS);
  const old = store.rows.get(first.session.id)!;
  assert.equal(old.replacedById, rotated.session.id);
  assert.ok(old.revokedAt);
});

test('reusing a rotated token revokes the whole family', async () => {
  const store = new MemorySessionStore();
  const t0 = new Date('2026-12-01T00:00:00Z');
  const first = await startSession(store, 'bs_1', {}, t0);
  const second = await rotateSession(store, first.refreshToken, {}, t0);
  assert.ok(second.ok);
  const later = new Date(t0.getTime() + 30_000);
  const reuse = await rotateSession(store, first.refreshToken, {}, later);
  assert.deepEqual(reuse, { ok: false, reason: 'reused' });
  assert.equal(await store.isFamilyActive(first.session.familyId), false);
  if (second.ok) assert.deepEqual(await rotateSession(store, second.refreshToken, {}, later), { ok: false, reason: 'revoked' });
});

test('parallel requests receive the same successor, older replays revoke', async () => {
  const store = new MemorySessionStore();
  const t0 = new Date('2026-12-01T00:00:00Z');
  const first = await startSession(store, 'bs_1', {}, t0);
  const [a, b] = await Promise.all([
    rotateSession(store, first.refreshToken, {}, t0),
    rotateSession(store, first.refreshToken, {}, t0),
  ]);
  assert.ok(a.ok);
  assert.deepEqual(b, a);
  assert.deepEqual(await rotateSession(store, first.refreshToken, {}, new Date(t0.getTime() + 29_999)), a);
  assert.ok((await rotateSession(store, a.refreshToken, {}, t0)).ok);
  assert.deepEqual(await rotateSession(store, first.refreshToken, {}, t0), { ok: false, reason: 'reused' });
  assert.equal(await store.isFamilyActive(first.session.familyId), false);
});

test('expired, unknown and logged-out tokens are refused', async () => {
  const store = new MemorySessionStore();
  const t0 = new Date('2026-12-01T00:00:00Z');
  const first = await startSession(store, 'bs_1', {}, t0);
  assert.deepEqual(await rotateSession(store, first.refreshToken, {}, new Date(t0.getTime() + REFRESH_TOKEN_TTL_MS + 1)), { ok: false, reason: 'expired' });
  assert.deepEqual(await rotateSession(store, 'x'.repeat(43)), { ok: false, reason: 'invalid' });
  assert.deepEqual(await rotateSession(store, 'short'), { ok: false, reason: 'invalid' });
  const other = await startSession(store, 'bs_2', {}, t0);
  assert.equal(await revokeSessionByToken(store, other.refreshToken, t0), other.session.familyId);
  assert.equal(await store.isFamilyActive(other.session.familyId), false);
  assert.deepEqual(await rotateSession(store, other.refreshToken, {}, t0), { ok: false, reason: 'revoked' });
});
