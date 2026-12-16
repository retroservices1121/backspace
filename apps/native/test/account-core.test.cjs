// Account details rules tests. Runs against the CommonJS build of src/features/settings/account-core.ts.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { accountUpdates, hasAccountUpdates, personalNameError, privateNames, validateAccountDraft } = require('../dist/test-build/features/settings/account-core.js');

const NOW = new Date(2026, 11, 16, 12);
const initial = { username: 'alice', firstName: 'Alice', lastName: 'Smith' };

test('privateNames reads the private relation defensively', () => {
  assert.deepEqual(privateNames({ firstName: 'A', lastName: 'B', email: 'x' }), { firstName: 'A', lastName: 'B' });
  assert.deepEqual(privateNames({ firstName: 3 }), { firstName: '', lastName: '' });
  assert.deepEqual(privateNames(null), { firstName: '', lastName: '' });
});

test('names follow web rules: optional, else 2-50 characters', () => {
  assert.equal(personalNameError(''), undefined);
  assert.equal(personalNameError('   '), undefined);
  assert.equal(personalNameError('A'), 'At least 2 characters.');
  assert.equal(personalNameError('Al'), undefined);
  assert.equal(personalNameError('x'.repeat(51)), 'At most 50 characters.');
});

test('validateAccountDraft checks names and an optional date of birth', () => {
  assert.deepEqual(validateAccountDraft({ ...initial, dateOfBirth: null }, NOW), {});
  assert.deepEqual(validateAccountDraft({ ...initial, firstName: 'A', dateOfBirth: null }, NOW), { firstName: 'At least 2 characters.' });
  assert.deepEqual(validateAccountDraft({ ...initial, dateOfBirth: { year: 1990, month: 2, day: 30 } }, NOW), { dateOfBirth: 'Enter a valid date of birth.' });
  assert.deepEqual(validateAccountDraft({ ...initial, dateOfBirth: { year: 2026, month: 12, day: 16 } }, NOW), { dateOfBirth: 'Your date of birth must be in the past.' });
  assert.deepEqual(validateAccountDraft({ ...initial, dateOfBirth: { year: 1990, month: 5, day: 4 } }, NOW), {});
});

test('accountUpdates sends only changed fields; blanks never clear', () => {
  assert.equal(hasAccountUpdates(accountUpdates(initial, { ...initial, dateOfBirth: null }, 'alice')), false);
  assert.equal(hasAccountUpdates(accountUpdates(initial, { ...initial, firstName: '', lastName: ' ', dateOfBirth: null }, null)), false);
  assert.deepEqual(accountUpdates(initial, { ...initial, username: 'Bob', firstName: ' Ally ', dateOfBirth: { year: 1990, month: 5, day: 4 } }, 'bob'), {
    user: { username: 'bob' },
    private: { firstName: 'Ally', dobYear: 1990, dobMonth: 5, dobDay: 4 },
  });
  // A case-only change to the same handle is not a change.
  assert.deepEqual(accountUpdates({ ...initial, username: 'Alice' }, { ...initial, dateOfBirth: null }, 'alice').user, {});
});
