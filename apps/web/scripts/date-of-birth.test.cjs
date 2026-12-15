const assert = require('node:assert/strict');
const { test } = require('node:test');
const { onboardingDateOfBirthError, dateOfBirthError, isValidDateOfBirth, latestClientDateOfBirth } = require('../src/lib/dateOfBirth.ts');

test('the server accepts only real dates strictly before the current UTC date', () => {
  const now = new Date(Date.UTC(2026, 11, 11, 12));
  assert.equal(isValidDateOfBirth({ year: 1990, month: 5, day: 17 }, now), true);
  assert.equal(isValidDateOfBirth({ year: 2026, month: 12, day: 10 }, now), true);
  assert.equal(isValidDateOfBirth({ year: 2026, month: 12, day: 11 }, now), false);
  assert.equal(isValidDateOfBirth({ year: 2026, month: 12, day: 12 }, now), false);
  assert.equal(isValidDateOfBirth({ year: 1990, month: 2, day: 31 }, now), false);
  assert.equal(isValidDateOfBirth({ year: 1990, month: 13, day: 1 }, now), false);
  assert.equal(isValidDateOfBirth({ year: 1899, month: 12, day: 31 }, now), false);
  assert.equal(isValidDateOfBirth({ year: 1900, month: 1, day: 1 }, now), false);
  assert.equal(isValidDateOfBirth({ year: 1900, month: 1, day: 2 }, now), true);
  assert.equal(isValidDateOfBirth({ year: 1990, month: 1 }, now), false);
});

test('clients stop two days before local today, which the server accepts in any timezone', () => {
  const now = new Date(2026, 11, 11, 15);
  assert.deepEqual(latestClientDateOfBirth(now), { year: 2026, month: 12, day: 9 });
  assert.deepEqual(latestClientDateOfBirth(new Date(2027, 0, 1, 0, 30)), { year: 2026, month: 12, day: 30 });
  assert.equal(dateOfBirthError({ year: 2026, month: 12, day: 9 }, now), null);
  assert.match(dateOfBirthError({ year: 2026, month: 12, day: 10 }, now), /past/);
  assert.match(dateOfBirthError({ year: 2026, month: 12, day: 11 }, now), /past/);
  assert.match(dateOfBirthError({ year: 2030, month: 1, day: 1 }, now), /past/);
  assert.match(dateOfBirthError({ year: 1990, month: 2, day: 30 }, now), /past/);
  assert.equal(dateOfBirthError(null, now), null);
  // Whatever the client's local date, its latest offered date is before the UTC date.
  for (const offsetHours of [-12, -5, 0, 5.5, 14]) {
    const utc = new Date(Date.UTC(2026, 11, 11, 23, 59));
    const local = new Date(utc.getTime() + offsetHours * 3600e3);
    const shifted = new Date(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), local.getUTCHours());
    assert.equal(isValidDateOfBirth(latestClientDateOfBirth(shifted), utc), true, `UTC${offsetHours}`);
  }
});

test('onboarding requires a complete past date within the native birth-year range', () => {
  const now = new Date(2026, 11, 11, 15);
  for (const dob of [null, undefined, {}, { year: 2000, month: 2 },
    { year: 2001, month: 2, day: 29 }, { year: 2026, month: 12, day: 11 },
    { year: 2027, month: 1, day: 1 }, { year: 1904, month: 12, day: 31 }]) {
    assert.ok(onboardingDateOfBirthError(dob, now));
  }
  assert.equal(onboardingDateOfBirthError({ year: 1905, month: 1, day: 1 }, now), null);
  assert.equal(onboardingDateOfBirthError({ year: 2000, month: 2, day: 29 }, now), null);
});
