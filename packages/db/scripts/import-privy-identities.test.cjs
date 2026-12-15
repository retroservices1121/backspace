const test = require('node:test');
const assert = require('node:assert/strict');
const { planUser } = require('./import-privy-identities.cjs');

test('skip exports with no usable sign-in method', () => {
  const plan = (...linked_accounts) => planUser({ id: 'did:privy:test', linked_accounts }, { skipApple: true });
  assert.equal(plan(), null);
  assert.equal(plan({ type: 'apple_oauth', subject: 'hidden' }), null);
  assert.equal(plan({ type: 'email', address: 'a@example.com' }), null);
  assert.equal(plan({ type: 'google_oauth', subject: 'google-id' }).identities.length, 1);
  assert.equal(plan({ type: 'email', address: 'A@example.com', verified: true }).email, 'a@example.com');
});
