// Onboarding rules tests. Runs against the CommonJS build of src/lib/onboarding-core.ts
// (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  ACCOUNT_UNAVAILABLE_MESSAGE,
  USERNAME_UNAVAILABLE_MESSAGE,
  createFailureMayHaveCommitted,
  createProfileErrorMessage,
  hasRequiredStep,
  isOnboardingComplete,
  latestDateOfBirth,
  onboardingStepsFor,
  planAfterCreateFailure,
  planOnboardingRetry,
  resolveOnboardingProfile,
  validateDateOfBirth,
} = require('../dist/test-build/lib/onboarding-core.js');

const COMPLETE = {
  username: 'ada',
  name: 'Ada Lovelace',
  avatar: { id: '1' },
  private: { userId: '1' },
  hasDateOfBirth: true,
  state: { onboarded: true },
};

test('a profile with avatar, username, display name, date of birth and onboarded flag is complete', () => {
  assert.equal(isOnboardingComplete(COMPLETE), true);
  assert.deepEqual(onboardingStepsFor(COMPLETE), []);
});

test('an avatar alone does not complete onboarding', () => {
  const profile = { ...COMPLETE, private: null, hasDateOfBirth: false, state: null };
  assert.equal(isOnboardingComplete(profile), false);
  assert.deepEqual(onboardingStepsFor(profile), ['private', 'userstate']);
});

test('a private row without a date of birth resumes on the date of birth only', () => {
  const profile = { ...COMPLETE, hasDateOfBirth: false };
  assert.equal(isOnboardingComplete(profile), false);
  assert.deepEqual(onboardingStepsFor(profile), ['dateOfBirth']);
});

test('a missing hasDateOfBirth flag counts as no date of birth', () => {
  const { hasDateOfBirth: _omitted, ...profile } = COMPLETE;
  assert.equal(isOnboardingComplete(profile), false);
});

test('resuming after only POST /user lands on every remaining step, media first', () => {
  const profile = { username: 'ada', name: 'Ada', avatar: null, private: null, state: null };
  assert.deepEqual(onboardingStepsFor(profile), ['media', 'private', 'userstate']);
});

test('a blank username or display name needs the profile step', () => {
  assert.deepEqual(onboardingStepsFor({ ...COMPLETE, name: '  ' }), ['profile']);
  assert.equal(isOnboardingComplete({ ...COMPLETE, username: '' }), false);
});

test('a missing or false onboarded flag keeps the person on onboarding', () => {
  const noRow = { ...COMPLETE, state: null };
  assert.deepEqual(onboardingStepsFor(noRow), ['userstate']);
  assert.equal(isOnboardingComplete(noRow), false);
  const notOnboarded = { ...COMPLETE, state: { onboarded: false } };
  assert.deepEqual(onboardingStepsFor(notOnboarded), ['userstate']);
  assert.equal(isOnboardingComplete(notOnboarded), false);
  assert.equal(hasRequiredStep(['userstate']), true);
  assert.equal(hasRequiredStep([]), false);
});

test('an account onboarded earlier (onboarded: true) stays complete', () => {
  assert.equal(isOnboardingComplete({ ...COMPLETE, state: { onboarded: true, extra: 1 } }), true);
});

test('date of birth is required and must be a real past date', () => {
  const now = new Date(2026, 11, 11, 15, 0, 0);
  assert.equal(validateDateOfBirth(null, now), 'Add your date of birth.');
  assert.equal(validateDateOfBirth({ year: 1990, month: 5, day: 17 }, now), null);
  assert.equal(validateDateOfBirth({ year: 2026, month: 12, day: 9 }, now), null);
  // Today and yesterday (local) are refused: in some timezone they are not before the UTC date.
  assert.match(validateDateOfBirth({ year: 2026, month: 12, day: 10 }, now), /past/);
  assert.match(validateDateOfBirth({ year: 2026, month: 12, day: 11 }, now), /past/);
  assert.match(validateDateOfBirth({ year: 2030, month: 1, day: 1 }, now), /past/);
  assert.match(validateDateOfBirth({ year: 1990, month: 2, day: 31 }, now), /valid/);
  assert.match(validateDateOfBirth({ year: 1990, month: 13, day: 1 }, now), /valid/);
  assert.match(validateDateOfBirth({ year: 1800, month: 1, day: 1 }, now), /valid/);
  assert.match(validateDateOfBirth({ year: 1990.5, month: 1, day: 1 }, now), /valid/);
});

test('POST /user refusals map to neutral copy', () => {
  const refused = Object.assign(new Error('server text'), { status: 403 });
  const held = Object.assign(new Error('server text'), { status: 409 });
  assert.equal(createProfileErrorMessage(refused), ACCOUNT_UNAVAILABLE_MESSAGE);
  assert.equal(createProfileErrorMessage(held), USERNAME_UNAVAILABLE_MESSAGE);
  assert.equal(createProfileErrorMessage(Object.assign(new Error('Bad username'), { status: 400 })), 'Bad username');
  assert.equal(createProfileErrorMessage('nope'), 'Something went wrong. Try again.');
  assert.doesNotMatch(ACCOUNT_UNAVAILABLE_MESSAGE + USERNAME_UNAVAILABLE_MESSAGE, /wait/i);
});

test('a retry after an ambiguous failure writes only what the reloaded profile lacks', () => {
  // POST /private committed but its response was lost: the reload shows the row, so it is not repeated.
  const reloaded = { ...COMPLETE, state: null, avatar: null };
  assert.deepEqual(planOnboardingRetry(reloaded), { action: 'write', steps: ['media', 'userstate'] });
  // Only the date of birth is missing: PATCH it rather than creating the private row again.
  assert.deepEqual(planOnboardingRetry({ ...COMPLETE, hasDateOfBirth: false }), { action: 'write', steps: ['dateOfBirth'] });
  // The private row never landed.
  assert.deepEqual(planOnboardingRetry({ ...COMPLETE, private: null, hasDateOfBirth: false }), { action: 'write', steps: ['private'] });
});

test('a retry finds every write already committed and leaves onboarding', () => {
  assert.deepEqual(planOnboardingRetry(COMPLETE), { action: 'done' });
  // The four profile writes committed but the onboarded flag did not: retry only that write.
  assert.deepEqual(planOnboardingRetry({ ...COMPLETE, state: null }), { action: 'write', steps: ['userstate'] });
  assert.deepEqual(planOnboardingRetry({ ...COMPLETE, state: { onboarded: false } }), { action: 'write', steps: ['userstate'] });
});

test('nothing is written when the profile could not be reloaded', () => {
  assert.deepEqual(planOnboardingRetry(undefined), { action: 'reload' });
});

test('a resolved null profile leads to the create plan', () => {
  assert.deepEqual(planOnboardingRetry(null), { action: 'create' });
});

test('a failed POST /user is reloaded before retrying unless the server definitely refused it', () => {
  assert.equal(createFailureMayHaveCommitted(Object.assign(new Error('Network request failed.'), { status: 0 })), true);
  assert.equal(createFailureMayHaveCommitted(Object.assign(new Error('Bad gateway'), { status: 502 })), true);
  assert.equal(createFailureMayHaveCommitted(Object.assign(new Error('held'), { status: 409 })), true);
  assert.equal(createFailureMayHaveCommitted(new Error('timeout')), true);
  assert.equal(createFailureMayHaveCommitted(Object.assign(new Error('refused'), { status: 403 })), false);
  assert.equal(createFailureMayHaveCommitted(Object.assign(new Error('Bad username'), { status: 400 })), false);
});

test('the latest date of birth offered is before the current UTC date in every timezone', () => {
  assert.deepEqual(latestDateOfBirth(new Date(2026, 11, 11, 23, 59)), new Date(2026, 11, 9));
  assert.deepEqual(latestDateOfBirth(new Date(2027, 0, 1, 0, 1)), new Date(2026, 11, 30));
  const utc = Date.UTC(2026, 11, 11, 23, 59);
  for (const offsetHours of [-12, -5, 0, 5.5, 14]) {
    const local = new Date(utc + offsetHours * 3600e3);
    const latest = latestDateOfBirth(new Date(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
    assert.ok(Date.UTC(latest.getFullYear(), latest.getMonth(), latest.getDate()) < Date.UTC(2026, 11, 11), `UTC${offsetHours}`);
  }
  // The server's 1900 floor and its 1900-01-01 "not provided" default are refused too.
  assert.match(validateDateOfBirth({ year: 1900, month: 1, day: 1 }, new Date(2010, 0, 1)), /valid/);
  assert.match(validateDateOfBirth({ year: 1899, month: 12, day: 31 }, new Date(2010, 0, 1)), /valid/);
  assert.equal(validateDateOfBirth({ year: 1900, month: 1, day: 2 }, new Date(2010, 0, 1)), null);
});

test('an ambiguous POST /user failure with a failed reload stays unresolved, never "create"', () => {
  const lost = Object.assign(new Error('Network request failed.'), { status: 0 });
  assert.deepEqual(planAfterCreateFailure(lost, undefined), { action: 'reload' });
  // The next attempt reloads first; while that fails it still writes nothing.
  assert.deepEqual(planOnboardingRetry(undefined), { action: 'reload' });
  // A resolved null profile leads to the create plan...
  assert.deepEqual(planOnboardingRetry(null), { action: 'create' });
  // ...and a row means only its missing writes run.
  const created = { username: 'ada', name: 'Ada', avatar: null, private: null, state: null };
  assert.deepEqual(planOnboardingRetry(created), { action: 'write', steps: ['media', 'private', 'userstate'] });
});

test('a 409 or lost response from POST /user resumes the row the reload finds', () => {
  const conflict = Object.assign(new Error('exists'), { status: 409 });
  const lost = Object.assign(new Error('Bad gateway'), { status: 502 });
  const created = { username: 'ada', name: 'Ada', avatar: null, private: null, state: null };
  assert.deepEqual(planAfterCreateFailure(conflict, created), { action: 'write', steps: ['media', 'private', 'userstate'] });
  assert.deepEqual(planAfterCreateFailure(lost, COMPLETE), { action: 'done' });
  // A 409 for a handle held by someone else: the reload shows no row of ours.
  assert.deepEqual(planAfterCreateFailure(conflict, null), { action: 'failed' });
  assert.deepEqual(planAfterCreateFailure(conflict, undefined), { action: 'reload' });
});

test('a definite POST /user refusal is reported without resuming', () => {
  const refused = Object.assign(new Error('refused'), { status: 403 });
  const invalid = Object.assign(new Error('Bad username'), { status: 400 });
  assert.deepEqual(planAfterCreateFailure(refused, undefined), { action: 'failed' });
  assert.deepEqual(planAfterCreateFailure(invalid, undefined), { action: 'failed' });
});

test('an existing profile skips the claim', async () => {
  const profile = await resolveOnboardingProfile(async () => COMPLETE, async () => assert.fail('unexpected claim'));
  assert.equal(profile, COMPLETE);
});

test('a claim reload can recover a profile even when the claim response was lost', async () => {
  for (const claim of [
    async () => ({ claimed: true }),
    async () => ({ claimed: false, alreadyExists: true }),
    async () => { throw new Error('network error'); },
  ]) {
    const profiles = [null, COMPLETE];
    assert.equal(await resolveOnboardingProfile(async () => profiles.shift(), claim), COMPLETE);
  }
});

test('only a definitive claim miss plus a fresh null profile permits creation', async () => {
  for (const reason of ['no_match', 'no_email']) {
    const calls = [];
    const result = await resolveOnboardingProfile(
      async () => { calls.push('self'); return null; },
      async () => { calls.push('claim'); return { claimed: false, reason }; },
    );
    assert.equal(result, null);
    assert.deepEqual(calls, ['self', 'claim', 'self']);
  }
});

test('an unresolved claim or failed reload blocks creation', async () => {
  for (const claim of [
    async () => ({ claimed: true }),
    async () => ({ claimed: false, alreadyExists: true }),
    async () => ({ claimed: false, reason: 'ambiguous_match' }),
    async () => { throw new Error('network error'); },
  ]) {
    await assert.rejects(resolveOnboardingProfile(async () => null, claim), /confirm your account/);
  }
  let loaded = false;
  await assert.rejects(resolveOnboardingProfile(async () => {
    if (loaded) throw new Error('reload failed');
    loaded = true;
    return null;
  }, async () => ({ claimed: false, reason: 'no_match' })), /reload failed/);
});
