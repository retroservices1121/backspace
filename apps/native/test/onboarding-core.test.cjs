// Onboarding rules tests. Runs against the CommonJS build of src/lib/onboarding-core.ts
// (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  ACCOUNT_UNAVAILABLE_MESSAGE,
  USERNAME_UNAVAILABLE_MESSAGE,
  createProfileErrorMessage,
  hasRequiredStep,
  isOnboardingComplete,
  onboardingStepsFor,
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

test('a profile with avatar, username, display name and date of birth is complete', () => {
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

test('a missing onboarded flag alone does not block completion', () => {
  const profile = { ...COMPLETE, state: null };
  assert.deepEqual(onboardingStepsFor(profile), ['userstate']);
  assert.equal(isOnboardingComplete(profile), true);
  assert.equal(hasRequiredStep(['userstate']), false);
  assert.equal(hasRequiredStep(['dateOfBirth', 'userstate']), true);
});

test('date of birth is required and must be a real past date', () => {
  const now = new Date(2026, 11, 11, 15, 0, 0);
  assert.equal(validateDateOfBirth(null, now), 'Add your date of birth.');
  assert.equal(validateDateOfBirth({ year: 1990, month: 5, day: 17 }, now), null);
  assert.equal(validateDateOfBirth({ year: 2026, month: 12, day: 10 }, now), null);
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
