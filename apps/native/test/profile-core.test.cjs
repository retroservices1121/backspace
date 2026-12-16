// Profile rules tests. Runs against the CommonJS build of src/features/profiles/profile-core.ts
// (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const {
  PROFILE_TABS,
  adjustCount,
  errorMessage,
  followListHref,
  followingIdsOf,
  isProfileTab,
  isSelfProfile,
  isVideoPath,
  joinedLabel,
  mediaUrl,
  normalizeSearchQuery,
  profileChanges,
  profileHref,
  richPlainText,
  richTextSegments,
  sameUsername,
  shortAge,
  shortCount,
  splitMentions,
  usernameFromParam,
  validateProfileDraft,
  withFollowing,
} = require('../dist/test-build/features/profiles/profile-core.js');

test('tabs follow web order and are recognised', () => {
  assert.deepEqual(PROFILE_TABS.map((tab) => tab.key), ['posts', 'replies', 'media', 'likes']);
  assert.equal(isProfileTab('media'), true);
  assert.equal(isProfileTab('bookmarks'), false);
  assert.equal(isProfileTab(undefined), false);
});

test('profile routes encode the username', () => {
  assert.equal(profileHref('alice'), '/user/alice');
  assert.equal(profileHref('a b'), '/user/a%20b');
  assert.equal(followListHref('alice', 'followers'), '/user/alice/followers');
  assert.equal(followListHref('alice', 'following'), '/user/alice/following');
});

test('usernameFromParam decodes, trims, strips @ and takes the first of repeated params', () => {
  assert.equal(usernameFromParam('alice'), 'alice');
  assert.equal(usernameFromParam('%40alice'), 'alice');
  assert.equal(usernameFromParam(' @bob '), 'bob');
  assert.equal(usernameFromParam(['carol', 'dave']), 'carol');
  assert.equal(usernameFromParam(undefined), '');
  assert.equal(usernameFromParam('%E0%A4%A'), '%E0%A4%A', 'malformed escapes stay as-is');
});

test('sameUsername ignores case and rejects blanks', () => {
  assert.equal(sameUsername('Alice', 'alice'), true);
  assert.equal(sameUsername('alice', 'bob'), false);
  assert.equal(sameUsername('', ''), false);
  assert.equal(sameUsername(undefined, 'a'), false);
});

test('followingIdsOf reads accountId from /user/self following rows', () => {
  const ids = followingIdsOf({ following: [{ accountId: '12' }, { accountId: 7 }, { nope: 1 }, null, 'x'] });
  assert.deepEqual([...ids].sort(), ['12', '7']);
  assert.equal(followingIdsOf(null).size, 0);
  assert.equal(followingIdsOf({ following: 'bad' }).size, 0);
  assert.equal(followingIdsOf({}).size, 0);
});

test('withFollowing adds and removes a follow without mutating or duplicating', () => {
  const self = { username: 'me', following: [{ accountId: '1', createdAt: 'x' }] };
  const added = withFollowing(self, '2', true);
  assert.deepEqual(added.following.map((row) => row.accountId), ['1', '2']);
  assert.equal(self.following.length, 1, 'input untouched');
  assert.equal(added.username, 'me');
  const again = withFollowing(added, '2', true);
  assert.equal(again.following.length, 2, 'no duplicate rows');
  const removed = withFollowing(added, '1', false);
  assert.deepEqual(removed.following.map((row) => row.accountId), ['2']);
  assert.deepEqual(withFollowing({ username: 'x' }, '5', true).following, [{ accountId: '5' }]);
  assert.equal(withFollowing(null, '5', true), null);
});

test('adjustCount never goes negative', () => {
  assert.equal(adjustCount(3, 1), 4);
  assert.equal(adjustCount(0, -1), 0);
  assert.equal(adjustCount(Number.NaN, 1), 1);
});

test('normalizeSearchQuery trims, drops leading @ and caps length', () => {
  assert.equal(normalizeSearchQuery('  @@alice '), 'alice');
  assert.equal(normalizeSearchQuery('   '), '');
  assert.equal(normalizeSearchQuery('@'), '');
  assert.equal(normalizeSearchQuery('x'.repeat(80)).length, 50);
  assert.equal(normalizeSearchQuery('Bob'), 'Bob', 'case is kept: the server match is case-sensitive');
});

test('shortCount abbreviates like web makeShortNumber', () => {
  assert.equal(shortCount(0), '0');
  assert.equal(shortCount(999), '999');
  assert.equal(shortCount(1000), '1K');
  assert.equal(shortCount(1250), '1.2K');
  assert.equal(shortCount(999_999), '999K');
  assert.equal(shortCount(1_500_000), '1.5M');
  assert.equal(shortCount(2_000_000_000), '2B');
  assert.equal(shortCount(-5), '0');
});

test('joinedLabel formats month and year', () => {
  assert.equal(joinedLabel(new Date(2024, 2, 15).toISOString()), 'Joined March 2024');
  assert.equal(joinedLabel(undefined), null);
  assert.equal(joinedLabel('not a date'), null);
});

test('shortAge buckets like the feed header', () => {
  const now = new Date(2026, 11, 15, 12, 0, 0).getTime();
  const ago = (ms) => new Date(now - ms).toISOString();
  assert.equal(shortAge(ago(5_000), now), 'now');
  assert.equal(shortAge(ago(-60_000), now), 'now', 'clock skew');
  assert.equal(shortAge(ago(5 * 60_000), now), '5m');
  assert.equal(shortAge(ago(3 * 3_600_000), now), '3h');
  assert.equal(shortAge(ago(2 * 86_400_000), now), '2d');
  assert.equal(shortAge(new Date(2026, 2, 4).toISOString(), now), 'Mar 4');
  assert.equal(shortAge(new Date(2025, 2, 4).toISOString(), now), 'Mar 4, 2025');
  assert.equal(shortAge('garbage', now), '');
});

test('splitMentions finds @usernames but not emails', () => {
  assert.deepEqual(splitMentions('hi @alice and @bob_2!'), [
    { kind: 'text', text: 'hi ' },
    { kind: 'mention', text: '@alice', username: 'alice' },
    { kind: 'text', text: ' and ' },
    { kind: 'mention', text: '@bob_2', username: 'bob_2' },
    { kind: 'text', text: '!' },
  ]);
  assert.deepEqual(splitMentions('@start'), [{ kind: 'mention', text: '@start', username: 'start' }]);
  assert.deepEqual(splitMentions('mail me@example.com'), [{ kind: 'text', text: 'mail me@example.com' }]);
  assert.deepEqual(splitMentions('just @'), [{ kind: 'text', text: 'just @' }]);
  assert.deepEqual(splitMentions(''), []);
  const rebuilt = splitMentions('(@a) @b\n@c').map((segment) => segment.text).join('');
  assert.equal(rebuilt, '(@a) @b\n@c', 'segments reassemble the original text');
});

test('mediaUrl resolves R2 and URL hosts only', () => {
  assert.equal(mediaUrl({ host: 'R2', path: '/avatars/user/x.png' }, 'https://cdn.example.com/'), 'https://cdn.example.com/avatars/user/x.png');
  assert.equal(mediaUrl({ host: 'R2', path: 'a.png' }, ''), null);
  assert.equal(mediaUrl({ host: 'R2', path: 'a.png' }, 'ftp://x'), null);
  assert.equal(mediaUrl({ host: 'URL', path: 'https://x.test/a.png' }, null), 'https://x.test/a.png');
  assert.equal(mediaUrl({ host: 'URL', path: 'javascript:alert(1)' }, null), null);
  assert.equal(mediaUrl({ host: 'FIREBASE', path: 'a.png' }, 'https://cdn'), null);
  assert.equal(mediaUrl(null, 'https://cdn'), null);
  assert.equal(isVideoPath({ path: 'clip.MP4' }), true);
  assert.equal(isVideoPath({ path: 'x', fileExtension: 'png' }), false);
});

test('validateProfileDraft requires a name and limits lengths', () => {
  assert.deepEqual(validateProfileDraft({ name: 'Alice', bio: '' }), {});
  assert.ok(validateProfileDraft({ name: '   ', bio: '' }).name);
  assert.ok(validateProfileDraft({ name: 'x'.repeat(51), bio: '' }).name);
  assert.ok(validateProfileDraft({ name: 'A', bio: 'x'.repeat(301) }).bio);
  assert.deepEqual(validateProfileDraft({ name: 'A', bio: 'x'.repeat(300) }), {});
});

test('profileChanges sends only trimmed changed fields', () => {
  const initial = { name: 'Alice', bio: 'Hello' };
  assert.deepEqual(profileChanges(initial, { name: ' Alice ', bio: 'Hello' }), {});
  assert.deepEqual(profileChanges(initial, { name: 'Alicia', bio: 'Hello' }), { name: 'Alicia' });
  assert.deepEqual(profileChanges(initial, { name: 'Alice', bio: '' }), { bio: '' }, 'clearing the bio is a change');
});

test('errorMessage falls back for non-errors', () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage('x'), 'Something went wrong.');
  assert.equal(errorMessage(new Error(''), 'Try again.'), 'Try again.');
});

test('rich text: Slate JSON becomes readable lines with tappable mentions', () => {
  const doc = JSON.stringify([
    { type: 'paragraph', children: [{ text: 'Hello ' }, { type: 'mention', user: 'alice', children: [{ text: '@alice' }] }, { text: '!', bold: true }] },
    { type: 'paragraph', children: [{ text: 'See ' }, { type: 'link', url: 'https://x.y', children: [{ text: 'this' }] }] },
    { type: 'image', url: 'https://x.y/a.png', children: [{ text: '' }] },
    { type: 'paragraph', children: [{ text: '' }] },
  ]);
  assert.deepEqual(richTextSegments(doc), [
    { kind: 'text', text: 'Hello ' },
    { kind: 'mention', text: '@alice', username: 'alice' },
    { kind: 'text', text: '!\nSee this' },
  ]);
  assert.equal(richPlainText(doc), 'Hello @alice!\nSee this');
});

test('rich text: invalid mention users fall back to their text', () => {
  const doc = JSON.stringify([{ type: 'paragraph', children: [{ type: 'mention', user: 'bad name', children: [{ text: '@bad name' }] }] }]);
  assert.deepEqual(richTextSegments(doc), [{ kind: 'text', text: '@bad name' }]);
});

test('rich text: plain and non-Slate JSON text keep the plain-text path', () => {
  assert.deepEqual(richTextSegments('hi @bob'), [{ kind: 'text', text: 'hi ' }, { kind: 'mention', text: '@bob', username: 'bob' }]);
  assert.equal(richPlainText('[1, 2, 3]'), '[1, 2, 3]');
  assert.equal(richPlainText('[not json'), '[not json');
  assert.equal(richPlainText('{"type":"paragraph"}'), '{"type":"paragraph"}');
});

test('isSelfProfile compares ids, not usernames', () => {
  assert.equal(isSelfProfile({ id: '1', uuid: 'u1' }, { uuid: 'u1', id: '1' }), true);
  assert.equal(isSelfProfile({ id: '2', uuid: 'u2' }, { uuid: 'u1', id: '2' }), false);
  assert.equal(isSelfProfile({ id: '7' }, { uuid: 'u1', id: 7 }), true);
  assert.equal(isSelfProfile({ id: '7' }, { uuid: 'u1' }), false);
  assert.equal(isSelfProfile(undefined, { uuid: 'u1' }), false);
  assert.equal(isSelfProfile({ id: '1' }, null), false);
});
