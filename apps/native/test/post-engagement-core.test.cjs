// Post engagement and rollback-scoping tests. Runs against the CommonJS build of
// src/features/profiles/post-engagement-core.ts and profile-core.ts (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { engagementCount, isEngaged, patchCachedPosts, withEngagement, withReplyDelta } = require('../dist/test-build/features/profiles/post-engagement-core.js');
const { canRollBack, selfUuidOf, withFollowing } = require('../dist/test-build/features/profiles/profile-core.js');

function post(overrides = {}) {
  return { id: '7', uuid: 'u7', author: { id: '1', username: 'alice' }, likes: [], reposts: [], bookmarks: [], _count: { likes: 2, reposts: 0, bookmarks: 0, comments: 1 }, ...overrides };
}

test('withEngagement flips state and moves the count by one', () => {
  const liked = withEngagement(post(), 'like', true);
  assert.equal(isEngaged(liked, 'like'), true);
  assert.equal(engagementCount(liked, 'like'), 3);
  const unliked = withEngagement(liked, 'like', false);
  assert.equal(isEngaged(unliked, 'like'), false);
  assert.equal(engagementCount(unliked, 'like'), 2);
});

test('withEngagement is a no-op (same object) when the state already matches', () => {
  const p = post();
  assert.equal(withEngagement(p, 'like', false), p);
  const reposted = withEngagement(p, 'repost', true);
  assert.equal(withEngagement(reposted, 'repost', true), reposted);
});

test('withEngagement uses the exact server count when given, and never goes below zero', () => {
  const p = withEngagement(post(), 'bookmark', true, 12);
  assert.equal(engagementCount(p, 'bookmark'), 12);
  assert.equal(isEngaged(p, 'bookmark'), true);
  assert.equal(engagementCount(withEngagement(post(), 'repost', false, -3), 'repost'), 0);
  const zero = post({ likes: [{}], _count: { likes: 0 } });
  assert.equal(engagementCount(withEngagement(zero, 'like', false), 'like'), 0);
});

test('withEngagement tolerates posts without viewer rows or counts', () => {
  const bare = { id: '9', author: {} };
  const bookmarked = withEngagement(bare, 'bookmark', true);
  assert.equal(isEngaged(bookmarked, 'bookmark'), true);
  assert.equal(engagementCount(bookmarked, 'bookmark'), 1);
});

test('withReplyDelta adjusts the reply count', () => {
  assert.equal(withReplyDelta(post(), 1)._count.comments, 2);
  assert.equal(withReplyDelta(post({ _count: { comments: 0 } }), -1)._count.comments, 0);
});

test('patchCachedPosts patches lists, single posts and infinite pages, keeping identity elsewhere', () => {
  const target = post();
  const other = post({ id: '8' });
  const list = [other, target];
  const patched = patchCachedPosts(list, '7', (p) => withEngagement(p, 'like', true));
  assert.notEqual(patched, list);
  assert.equal(patched[0], other, 'untouched rows keep identity');
  assert.equal(isEngaged(patched[1], 'like'), true);

  const unrelated = [other];
  assert.equal(patchCachedPosts(unrelated, '7', (p) => withEngagement(p, 'like', true)), unrelated);

  assert.equal(isEngaged(patchCachedPosts(target, '7', (p) => withEngagement(p, 'like', true)), 'like'), true);

  const infinite = { pages: [[other], [target]], pageParams: [null, 'x'] };
  const next = patchCachedPosts(infinite, '7', (p) => withEngagement(p, 'repost', true));
  assert.equal(next.pageParams, infinite.pageParams);
  assert.equal(next.pages[0], infinite.pages[0]);
  assert.equal(isEngaged(next.pages[1][0], 'repost'), true);

  assert.equal(patchCachedPosts(null, '7', (p) => p), null);
  const profile = { id: '7', username: 'alice' };
  assert.equal(patchCachedPosts(profile, '7', () => ({})), profile, 'non-post rows sharing an id are left alone');
});

test('selfUuidOf reads the cached self identity', () => {
  assert.equal(selfUuidOf({ uuid: 'abc' }), 'abc');
  assert.equal(selfUuidOf({ uuid: '' }), null);
  assert.equal(selfUuidOf(null), null);
  assert.equal(selfUuidOf(undefined), null);
});

test('canRollBack only for the same signed-in account', () => {
  assert.equal(canRollBack('a', { uuid: 'a' }), true);
  assert.equal(canRollBack('a', undefined), false, 'cache cleared by sign-out');
  assert.equal(canRollBack('a', { uuid: 'b' }), false, 'another account signed in');
  assert.equal(canRollBack(null, { uuid: 'a' }), false, 'nothing was applied');
});

test('inverse follow rollback restores the current cache without a snapshot', () => {
  const self = { uuid: 'a', following: [{ accountId: '1' }] };
  const optimistic = withFollowing(self, '2', true);
  const rolledBack = withFollowing(optimistic, '2', false);
  assert.deepEqual(rolledBack.following, [{ accountId: '1' }]);
});
