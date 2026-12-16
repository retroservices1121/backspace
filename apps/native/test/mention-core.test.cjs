// Composer @mention typeahead tests. Runs against the CommonJS build of src/features/posts/mention-core.ts.
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { activeMention, insertMention, mentionSuggestions, mentionToken, MAX_MENTION_SUGGESTIONS } = require('../dist/test-build/features/posts/mention-core.js');

test('activeMention finds an @token right before the cursor', () => {
  assert.deepEqual(activeMention('@', 1), { start: 0, query: '' });
  assert.deepEqual(activeMention('hi @jo', 6), { start: 3, query: 'jo' });
  assert.deepEqual(activeMention('hi\n@jo_1', 8), { start: 3, query: 'jo_1' });
  assert.deepEqual(activeMention('hi @jo there', 6), { start: 3, query: 'jo' });
});

test('activeMention ignores emails, finished tokens and bad cursors', () => {
  assert.equal(activeMention('mail me@x', 9), null);
  assert.equal(activeMention('hi @jo ', 7), null);
  assert.equal(activeMention('no mention', 4), null);
  assert.equal(activeMention('@jo', 10), null);
  assert.equal(activeMention('@jo', -1), null);
});

test('mentionToken uses the braceless form web renders, braced only for legacy handles', () => {
  assert.equal(mentionToken('alice_1'), '@alice_1');
  assert.equal(mentionToken('a'), '@{a}');
  assert.equal(mentionToken('al-ice'), '@{al-ice}');
});

test('insertMention replaces the typed token and places the cursor after a space', () => {
  assert.deepEqual(insertMention('hi @jo', { start: 3, query: 'jo' }, 6, 'jonas'), { text: 'hi @jonas ', cursor: 10 });
  assert.deepEqual(insertMention('hi @jo and more', { start: 3, query: 'jo' }, 6, 'jonas'), { text: 'hi @jonas and more', cursor: 10 });
  // Cursor mid-word: the rest of that word is replaced too.
  assert.deepEqual(insertMention('@joXX tail', { start: 0, query: 'jo' }, 3, 'jonas'), { text: '@jonas tail', cursor: 7 });
});

test('insertMention keeps punctuation and line breaks after the handle', () => {
  assert.deepEqual(insertMention('@jo—thanks!', { start: 0, query: 'jo' }, 3, 'jonas'), { text: '@jonas—thanks!', cursor: 6 });
  assert.deepEqual(insertMention('hi @jo, see you', { start: 3, query: 'jo' }, 6, 'jonas'), { text: 'hi @jonas, see you', cursor: 9 });
  assert.deepEqual(insertMention('ask @jo.', { start: 4, query: 'jo' }, 7, 'jonas'), { text: 'ask @jonas.', cursor: 10 });
  assert.deepEqual(insertMention('@jo-ish', { start: 0, query: 'jo' }, 3, 'jonas'), { text: '@jonas-ish', cursor: 6 });
  assert.deepEqual(insertMention('@', { start: 0, query: '' }, 1, 'jonas'), { text: '@jonas ', cursor: 7 });
  assert.deepEqual(insertMention('@jo\nnext line', { start: 0, query: 'jo' }, 3, 'jonas'), { text: '@jonas \nnext line', cursor: 7 });
  assert.deepEqual(insertMention('@jo\n\nmore', { start: 0, query: 'jo' }, 3, 'jonas'), { text: '@jonas \n\nmore', cursor: 7 });
});

test('mentionSuggestions keeps username prefix matches, drops self and duplicates, caps the list', () => {
  const users = [
    { id: '1', username: 'Jonas' },
    { id: '2', username: 'bob', name: 'Jo Bob' },
    { id: '1', username: 'Jonas' },
    { id: '3', username: 'joe' },
    { id: '4', username: 'jo' },
  ];
  assert.deepEqual(mentionSuggestions(users, 'jo', '4').map((u) => u.id), ['1', '3']);
  // Bare `@`: every candidate (the viewer's follows), still without self and duplicates.
  assert.deepEqual(mentionSuggestions(users, '', '4').map((u) => u.id), ['1', '2', '3']);
  assert.deepEqual(mentionSuggestions(undefined, 'jo'), []);
  const many = Array.from({ length: 20 }, (_, i) => ({ id: String(i), username: `jo${i}` }));
  assert.equal(mentionSuggestions(many, 'jo').length, MAX_MENTION_SUGGESTIONS);
});
