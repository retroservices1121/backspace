import assert from 'node:assert/strict';
import test from 'node:test';
import { AuthError, linkVerifiedEmail, resolvePrincipal } from '../src';
import { MemoryLinkStore } from './memory-stores';

function storeWithPrivyUser() {
  const store = new MemoryLinkStore();
  store.users.push({ userId: '1', authId: 'did:privy:cm123', privateEmail: 'Alice@Example.com' });
  store.users.push({ userId: '2', authId: 'firebase-uid-xyz', privateEmail: 'legacy@example.com' });
  return store;
}

test('an existing Privy user signing in with a verified email keeps their account (principal id = DID)', async () => {
  const store = storeWithPrivyUser();
  const result = await resolvePrincipal(store, { provider: 'email', subject: 'alice@example.com', email: 'alice@example.com', emailVerified: true });
  assert.equal(result.principal.id, 'did:privy:cm123');
  assert.equal(result.via, 'user_email');
  assert.deepEqual(store.links, [{ userId: '1', authId: 'did:privy:cm123', principalId: 'did:privy:cm123', provider: 'email' }]);
  // A later Google login with the same verified email lands on the same principal.
  const google = await resolvePrincipal(store, { provider: 'google', subject: 'g-1', email: 'ALICE@example.com', emailVerified: true });
  assert.equal(google.principal.id, 'did:privy:cm123');
  assert.equal(google.via, 'principal_email');
  // And the identity is now known directly.
  assert.equal((await resolvePrincipal(store, { provider: 'google', subject: 'g-1', email: null, emailVerified: false })).principal.id, 'did:privy:cm123');
});

test('Apple private-relay emails link when verified', async () => {
  const store = new MemoryLinkStore();
  store.users.push({ userId: '3', authId: 'did:privy:relay', privateEmail: 'abc@privaterelay.appleid.com' });
  const r = await resolvePrincipal(store, { provider: 'apple', subject: '000.apple', email: 'abc@privaterelay.appleid.com', emailVerified: true });
  assert.equal(r.principal.id, 'did:privy:relay');
});

test('legacy Firebase users are linked the same way (no authId rewrite)', async () => {
  const store = storeWithPrivyUser();
  const r = await resolvePrincipal(store, { provider: 'apple', subject: 'apple-1', email: 'legacy@example.com', emailVerified: true });
  assert.equal(r.principal.id, 'firebase-uid-xyz');
});

test('an unverified email never links to an existing account', async () => {
  const store = storeWithPrivyUser();
  const r = await resolvePrincipal(store, { provider: 'google', subject: 'g-2', email: 'alice@example.com', emailVerified: false }, { makeId: () => 'bs_new' });
  assert.equal(r.principal.id, 'bs_new');
  assert.equal(r.principal.email, null);
  assert.equal(r.via, 'new');
  assert.equal(store.links.length, 0);
});

test('new people get a bs_ principal with their verified email', async () => {
  const store = new MemoryLinkStore();
  const r = await resolvePrincipal(store, { provider: 'email', subject: 'new@example.com', email: 'new@example.com', emailVerified: true });
  assert.match(r.principal.id, /^bs_[0-9a-f-]{36}$/);
  assert.equal(r.principal.email, 'new@example.com');
  assert.equal(r.created, true);
});

test('a principal pre-created by the Privy import (no email) accepts the verified legacy address', async () => {
  const store = storeWithPrivyUser();
  await store.createPrincipal({ id: 'did:privy:cm123', email: null, emailVerified: false, now: new Date() });
  await store.createIdentity({ principalId: 'did:privy:cm123', provider: 'apple', subject: 'apple-hidden', email: null, emailVerified: false });
  const viaApple = await resolvePrincipal(store, { provider: 'apple', subject: 'apple-hidden', email: null, emailVerified: false });
  assert.equal(viaApple.principal.id, 'did:privy:cm123');
  await store.createPrincipal({ id: 'bs_other', email: null, emailVerified: false, now: new Date() });
  await assert.rejects(linkVerifiedEmail(store, 'bs_other', 'alice@example.com'), { code: 'email_conflict' });
  const viaEmail = await resolvePrincipal(store, { provider: 'email', subject: 'alice@example.com', email: 'alice@example.com', emailVerified: true });
  assert.equal(viaEmail.principal.id, 'did:privy:cm123');
  assert.equal(viaEmail.created, false);
  assert.equal(viaEmail.principal.emailVerified, true);
  assert.equal(viaEmail.principal.email, 'alice@example.com');
});

test('ambiguous email matches and disabled principals are refused', async () => {
  const store = new MemoryLinkStore();
  store.users.push({ userId: '1', authId: 'a', privateEmail: 'dup@example.com' }, { userId: '2', authId: 'b', privateEmail: 'DUP@example.com' });
  await assert.rejects(resolvePrincipal(store, { provider: 'email', subject: 'dup@example.com', email: 'dup@example.com', emailVerified: true }), (e: unknown) => e instanceof AuthError && e.code === 'ambiguous_account');

  const s2 = new MemoryLinkStore();
  const p = await s2.createPrincipal({ id: 'bs_x', email: 'off@example.com', emailVerified: true, now: new Date() });
  s2.principals.get(p.id)!.disabledAt = new Date();
  await assert.rejects(resolvePrincipal(s2, { provider: 'email', subject: 'off@example.com', email: 'off@example.com', emailVerified: true }), (e: unknown) => e instanceof AuthError && e.code === 'account_disabled');
});

test('stale private addresses cannot claim existing principals or first-party subjects', async () => {
  const store = storeWithPrivyUser();
  await store.createPrincipal({ id: 'did:privy:cm123', email: 'other@example.com', emailVerified: true, now: new Date() });
  store.users.push({ authId: 'bs_old', userId: '3', privateEmail: 'new@example.com' });
  for (const email of ['alice@example.com', 'new@example.com']) {
    for (const provider of ['google', 'email'] as const) {
      await assert.rejects(resolvePrincipal(store, { provider, subject: email, email, emailVerified: true }),
        { code: 'email_conflict', status: 409, message: /contact support/ });
    }
  }
  assert.equal(store.principals.size, 1);
  assert.equal(store.identities.length, 0);
  const email = 'other@example.com';
  const recovered = await resolvePrincipal(store, { provider: 'email', subject: email, email, emailVerified: true });
  assert.equal(recovered.principal.id, 'did:privy:cm123');
  assert.equal(store.links.length, 0);
});

test('a pending Google signup cannot attach a stale private address through a bound code', async () => {
  const store = storeWithPrivyUser();
  await store.createPrincipal({ id: 'did:privy:cm123', email: 'other@example.com', emailVerified: true, now: new Date() });
  const email = 'alice@example.com';
  const { principal } = await resolvePrincipal(store, { provider: 'google', subject: 'pending', email, emailVerified: false });
  await assert.rejects(linkVerifiedEmail(store, principal.id, email), { code: 'email_conflict' });
  assert.equal((await store.findPrincipal(principal.id))?.email, null);
  assert.equal(await store.findIdentity('email', email), null);
});

test('social login and OTP share an imported alias without replacing the primary email', async () => {
  const store = new MemoryLinkStore();
  const id = 'did:privy:cm123';
  const email = 'alice@example.com';
  await store.createPrincipal({ id, email: 'primary@example.com', emailVerified: true, now: new Date() });
  await store.createIdentity({ principalId: id, provider: 'email', subject: email, email, emailVerified: true });
  for (const provider of ['apple', 'google', 'email'] as const) {
    const result = await resolvePrincipal(store, { provider, subject: email, email: email.toUpperCase(), emailVerified: true });
    assert.equal(result.principal.id, id);
    assert.equal(result.principal.email, 'primary@example.com');
    assert.equal(result.created, false);
    assert.equal((await store.findIdentity(provider, email))?.principalId, id);
  }
  assert.equal(store.principals.size, 1);
});

test('conflicting principal or legacy ownership blocks an imported alias before linking', async () => {
  const store = storeWithPrivyUser();
  await store.createPrincipal({ id: 'imported', email: null, emailVerified: false, now: new Date() });
  await store.createPrincipal({ id: 'other', email: 'taken@example.com', emailVerified: true, now: new Date() });
  for (const email of ['taken@example.com', 'alice@example.com']) {
    await store.createIdentity({ principalId: 'imported', provider: 'email', subject: email, email, emailVerified: true });
    for (const provider of ['google', 'email'] as const) {
      await assert.rejects(resolvePrincipal(store, { provider, subject: email, email, emailVerified: true }), { code: 'email_conflict' });
    }
    assert.equal(await store.findIdentity('google', email), null);
  }
  assert.equal(store.links.length, 0);
});

test('verified email attaches to the current social account and cannot be taken over', async () => {
  const store = storeWithPrivyUser();
  for (const id of ['bs_a', 'bs_b']) await store.createPrincipal({ id, email: null, emailVerified: false, now: new Date() });
  const email = 'mine@example.com';
  await linkVerifiedEmail(store, 'bs_a', email);
  assert.equal((await store.findPrincipalByEmail(email))?.id, 'bs_a');
  assert.equal((await store.findIdentity('email', email))?.principalId, 'bs_a');
  await assert.rejects(linkVerifiedEmail(store, 'bs_b', email), { code: 'email_conflict' });
  await assert.rejects(linkVerifiedEmail(store, 'bs_b', 'legacy@example.com'), { code: 'email_conflict' });
  assert.equal((await store.findPrincipal('bs_b'))?.email, null);
});

for (const owner of ['principal', 'identity', 'legacy', 'none']) {
  test(`known social login with newly verified email and ${owner} owner`, async () => {
    const store = storeWithPrivyUser();
    const email = owner === 'legacy' ? 'alice@example.com' : 'other@example.com';
    const social = { provider: 'google' as const, subject: 'known', email: null, emailVerified: false };
    const { principal } = await resolvePrincipal(store, social);
    if (owner === 'principal' || owner === 'identity') {
      await store.createPrincipal({ id: 'other', email: owner === 'principal' ? email : null, emailVerified: owner === 'principal', now: new Date() });
      if (owner === 'identity') await store.createIdentity({ principalId: 'other', provider: 'email', subject: email, email, emailVerified: true });
    }
    const result = await resolvePrincipal(store, { ...social, email: email.toUpperCase(), emailVerified: true });
    assert.equal(result.principal.id, principal.id);
    assert.equal(result.principal.email, owner === 'none' ? email : null);
    assert.equal((await store.findPrincipal(principal.id))?.emailVerified, owner === 'none');
  });
}

test('Google subject stays separate until a bound email code recovers the legacy profile', async () => {
  const store = storeWithPrivyUser();
  const email = 'alice@example.com';
  const google = { provider: 'google' as const, subject: 'third-party', email, emailVerified: false };
  const { principal } = await resolvePrincipal(store, google);
  assert.equal((await resolvePrincipal(store, google)).principal.email, null);
  assert.equal(store.links.length, 0);
  const claimed = await linkVerifiedEmail(store, principal.id, email);
  assert.equal(claimed.id, 'did:privy:cm123');
  assert.equal(store.links[0]?.provider, 'email');
  assert.equal((await store.findIdentity('email', email))?.principalId, claimed.id);
  assert.ok((await store.findPrincipal(principal.id))?.disabledAt);
  assert.equal((await resolvePrincipal(store, google)).principal.id, claimed.id);
});

test('a Google principal with an existing profile cannot transfer it through email recovery', async () => {
  const store = storeWithPrivyUser();
  const google = { provider: 'google' as const, subject: 'known', email: null, emailVerified: false };
  const { principal } = await resolvePrincipal(store, google);
  store.users.push({ userId: '3', authId: principal.id, privateEmail: null });
  await assert.rejects(linkVerifiedEmail(store, principal.id, 'alice@example.com'), { code: 'email_conflict' });
  assert.equal((await resolvePrincipal(store, google)).principal.id, principal.id);
  assert.equal(store.links.length, 0);
});
