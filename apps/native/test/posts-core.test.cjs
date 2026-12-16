// Feed pagination, post cache, rich text and composer rules. Runs against the CommonJS build of the
// pure modules in src/features/posts and src/lib (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const { canReadPost, dataHasPost, mapPostInData, mergeFeedPages, nextFeedCursor, prependToData, withCommentDelta, withCommentLike, withToggle, withViewCount } = require('../dist/test-build/features/posts/feed-core.js');
const { postTextDraft, postTextEdit, parseRichText, richTextToPlain, tokenizeText, isSafeLink } = require('../dist/test-build/features/posts/rich-text-core.js');
const { canSubmitPost, postableTargets, POST_MAX_LENGTH } = require('../dist/test-build/features/posts/post-targets-core.js');

const ids = (list) => list.map((item) => item.id);
const page = (...values) => values.map((id) => ({ id: String(id) }));

test('mergeFeedPages keeps order and drops repeats across pages', () => {
  assert.deepEqual(ids(mergeFeedPages([page(5, 4, 3), page(3, 2, 1)])), ['5', '4', '3', '2', '1']);
  assert.deepEqual(mergeFeedPages([]), []);
});

test('nextFeedCursor continues after a full page of new posts', () => {
  assert.equal(nextFeedCursor([page(6, 5, 4)], 3), '4');
  assert.equal(nextFeedCursor([page(6, 5, 4), page(3, 2, 1)], 3), '1');
});

test('nextFeedCursor stops on a short or empty page', () => {
  assert.equal(nextFeedCursor([page(6, 5)], 3), undefined);
  assert.equal(nextFeedCursor([page(6, 5, 4), []], 3), undefined);
  assert.equal(nextFeedCursor([], 3), undefined);
});

test('nextFeedCursor stops when the server ignores the cursor and repeats posts', () => {
  assert.equal(nextFeedCursor([page(6, 5, 4), page(6, 5, 4)], 3), undefined);
  assert.equal(nextFeedCursor([page(6, 5, 4), page(4, 3, 2)], 3), undefined);
});

const post = (id, extra = {}) => ({ id, likes: [], reposts: [], bookmarks: [], _count: { likes: 2, comments: 1, reposts: 0, bookmarks: 5 }, viewCount: 9, ...extra });

test('withToggle moves counts optimistically and takes the server count when given', () => {
  const liked = withToggle(post('1'), 'likes', true);
  assert.equal(liked.likes.length, 1);
  assert.equal(liked._count.likes, 3);
  assert.equal(withToggle(liked, 'likes', true)._count.likes, 3, 'already liked: no double count');
  assert.equal(withToggle(liked, 'likes', false)._count.likes, 2);
  const unbookmarked = withToggle(post('1', { bookmarks: [{}] }), 'bookmarks', false, 4);
  assert.equal(unbookmarked.bookmarks.length, 0);
  assert.equal(unbookmarked._count.bookmarks, 4);
  assert.equal(withToggle(post('1'), 'reposts', false)._count.reposts, 0, 'never negative');
});

test('comment and view helpers', () => {
  assert.equal(withCommentDelta(post('1'), 1)._count.comments, 2);
  assert.equal(withCommentDelta(post('1'), -5)._count.comments, 0);
  const same = post('1');
  assert.equal(withViewCount(same, 9), same);
  assert.equal(withViewCount(same, 10).viewCount, 10);
  const comment = { id: 'c', likes: [], _count: { likes: 0 } };
  assert.equal(withCommentLike(comment, true)._count.likes, 1);
  assert.equal(withCommentLike(comment, true, 7)._count.likes, 7);
});

test('mapPostInData updates single posts, lists and infinite pages, and removes on null', () => {
  const bump = (p) => ({ ...p, bumped: true });
  assert.equal(mapPostInData(post('1'), '1', bump).bumped, true);
  assert.equal(mapPostInData(post('2'), '1', bump).bumped, undefined);
  assert.equal(mapPostInData(null, '1', bump), null);
  const list = [post('1'), post('2')];
  assert.equal(mapPostInData(list, '3', bump), list, 'unchanged list keeps its reference');
  assert.deepEqual(ids(mapPostInData(list, '1', () => null)), ['2']);
  const infinite = { pages: [[post('1')], [post('2'), post('3')]], pageParams: [undefined, '1'] };
  const next = mapPostInData(infinite, '3', bump);
  assert.notEqual(next, infinite);
  assert.equal(next.pages[0], infinite.pages[0], 'untouched pages keep their reference');
  assert.equal(next.pages[1][1].bumped, true);
  assert.deepEqual(next.pageParams, infinite.pageParams);
  assert.equal(mapPostInData(infinite, '9', bump), infinite);
  const same = (p) => p;
  assert.equal(mapPostInData(list, '1', same), list, 'a no-op update keeps the list reference');
  assert.equal(mapPostInData(infinite, '3', same), infinite, 'a no-op update keeps infinite data');
});

test('dataHasPost finds a post in single, list and infinite shapes', () => {
  assert.equal(dataHasPost(post('1'), '1'), true);
  assert.equal(dataHasPost(post('1'), '2'), false);
  assert.equal(dataHasPost([post('1'), post('2')], '2'), true);
  assert.equal(dataHasPost({ pages: [[post('1')], [post('3')]] }, '3'), true);
  assert.equal(dataHasPost({ pages: [[post('1')]] }, '3'), false);
  assert.equal(dataHasPost(null, '1'), false);
  assert.equal(dataHasPost(undefined, '1'), false);
});

test('prependToData puts a new post at the top of the first page without duplicates', () => {
  const infinite = { pages: [[post('1')], [post('2')]], pageParams: [undefined, '1'] };
  assert.deepEqual(ids(prependToData(infinite, post('3')).pages[0]), ['3', '1']);
  assert.deepEqual(ids(prependToData([post('1'), post('3')], post('3'))), ['3', '1']);
  assert.equal(prependToData(undefined, post('3')), undefined);
});

test('tokenizeText finds braced and braceless mentions, links and hashtags', () => {
  assert.deepEqual(tokenizeText('hi @ada and @{grace_h} see https://backspace.to/x. #gm'), [
    { kind: 'text', text: 'hi ' },
    { kind: 'mention', username: 'ada' },
    { kind: 'text', text: ' and ' },
    { kind: 'mention', username: 'grace_h' },
    { kind: 'text', text: ' see ' },
    { kind: 'link', url: 'https://backspace.to/x', label: 'https://backspace.to/x' },
    { kind: 'text', text: '. ' },
    { kind: 'hashtag', tag: 'gm' },
  ]);
});

test('tokenizeText leaves emails and single-letter handles as text', () => {
  assert.deepEqual(tokenizeText('mail me@ada.io or @a'), [{ kind: 'text', text: 'mail me@ada.io or @a' }]);
  assert.deepEqual(tokenizeText('go to www.example.com'), [
    { kind: 'text', text: 'go to ' },
    { kind: 'link', url: 'https://www.example.com', label: 'www.example.com' },
  ]);
});

test('parseRichText reads plain text by line and Slate JSON documents', () => {
  assert.deepEqual(parseRichText('one\n\ntwo\n'), [
    { segments: [{ kind: 'text', text: 'one' }] },
    { segments: [] },
    { segments: [{ kind: 'text', text: 'two' }] },
  ]);
  const slate = JSON.stringify([
    { type: 'paragraph', children: [{ text: 'gm ', bold: true }, { type: 'mention', user: 'ada', children: [{ text: '' }] }, { text: '' }] },
    { type: 'paragraph', children: [{ type: 'link', url: 'backspace.to', children: [{ text: 'backspace.to' }] }] },
    { type: 'bulleted-list', children: [{ type: 'list-item', children: [{ text: 'a' }] }] },
    { type: 'paragraph', children: [{ text: '' }] },
  ]);
  assert.deepEqual(parseRichText(slate), [
    { segments: [{ kind: 'text', text: 'gm ', bold: true }, { kind: 'mention', username: 'ada' }] },
    { segments: [{ kind: 'link', url: 'https://backspace.to', label: 'backspace.to' }] },
    { segments: [{ kind: 'text', text: 'a' }], variant: 'item' },
  ]);
  assert.equal(richTextToPlain(slate), 'gm @ada\nbackspace.to\na');
  assert.deepEqual(parseRichText('[not json'), [{ segments: [{ kind: 'text', text: '[not json' }] }]);
  assert.deepEqual(parseRichText(''), []);
});

test('plain JSON arrays survive rendering and editing', () => {
  for (const text of ['[]', '[1, 2, 3]', '[{"children":[1]}]', '[{"text":"hello"},42]']) {
    assert.equal(richTextToPlain(text), text);
  }
});

test('isSafeLink only allows http(s)', () => {
  assert.equal(isSafeLink('https://backspace.to'), true);
  assert.equal(isSafeLink('javascript:alert(1)'), false);
  assert.equal(isSafeLink('backspace://x'), false);
});

test('postableTargets keeps channels the role may write to', () => {
  const membership = (role, channels, extra = {}) => ({ role, community: { id: 'c1', name: 'Alpha', ownerId: role === 'OWNER' ? '7' : '1', channels, ...extra } });
  const channels = [
    { id: 'a', name: 'general', type: 'CHAT', writePermission: 'EVERYONE' },
    { id: 'b', name: 'members', type: 'POST', writePermission: 'MEMBER' },
    { id: 'c', name: 'mods', type: 'LIBRARY', writePermission: 'MODERATOR' },
    { id: 'd', name: 'default' },
    { id: 'e', name: 'discussion', type: 'DISCUSSION' },
    { id: 'f', name: 'live', type: 'LIVESTREAM' },
  ];
  assert.deepEqual(postableTargets([membership('MEMBER', channels)], '7').map((t) => t.channelId), ['a', 'b', 'd']);
  assert.deepEqual(postableTargets([membership('OWNER', channels)], '7').map((t) => t.channelId), ['a', 'b', 'c', 'd']);
  assert.deepEqual(postableTargets([membership('OWNER', channels, { archivedAt: '2026-01-01T00:00:00Z' })], '7'), []);
  assert.deepEqual(postableTargets([membership('BLOCKED', channels)], '7'), []);
  assert.deepEqual(postableTargets([membership('OWNER', channels, { archived: true })], '7'), []);
  assert.deepEqual(postableTargets([membership('MEMBER', [channels[0]])], '7')[0], { communityId: 'c1', communityName: 'Alpha', channelId: 'a', channelName: 'general' });
});

test('only Community.ownerId proves ownership in the audience picker', () => {
  const channels = [{ id: 'm', name: 'mods', writePermission: 'MODERATOR' }];
  const community = (ownerId) => ({ id: 'c1', name: 'Alpha', ownerId, channels });
  // Legacy OWNER row for someone who no longer owns the community: no destinations.
  assert.deepEqual(postableTargets([{ role: 'OWNER', community: community('99') }], '7'), []);
  // The real owner gets OWNER powers whatever their member row says (ids may be numbers).
  assert.equal(postableTargets([{ role: 'MEMBER', community: community(7) }], '7').length, 1);
  assert.equal(postableTargets([{ role: 'BLOCKED', community: community('7') }], '7').length, 1);
  // Unknown viewer id never counts as ownership.
  assert.deepEqual(postableTargets([{ role: 'OWNER', community: community('7') }], null), []);
});

test('canSubmitPost needs text or media and respects the limit', () => {
  assert.equal(canSubmitPost('  ', false), false);
  assert.equal(canSubmitPost('  ', true), true);
  assert.equal(canSubmitPost('gm', false), true);
  assert.equal(canSubmitPost('x'.repeat(POST_MAX_LENGTH + 1), false), false);
});

test('restricted posts require server authorization even when cached', () => {
  const message = { channel: { readPermission: 'SUBSCRIBER' } };
  assert.equal(canReadPost({ message }), false);
  assert.equal(canReadPost({ message, canRead: true }), true);
  assert.equal(canReadPost({ message: {} }), false);
  assert.equal(canReadPost({ message: null }), true);
  assert.equal(canReadPost({ message: { channel: { readPermission: 'EVERYONE' } } }), true);
  assert.equal(canReadPost({ canRead: false }), false);
});

test('composer excludes channels above the member’s read permission', () => {
  const channel = { id: '1', name: 'mods', readPermission: 'MODERATOR', writePermission: 'MEMBER' };
  const community = { id: '2', name: 'group', channels: [channel] };
  assert.deepEqual(postableTargets([{ role: 'MEMBER', community }], '7'), []);
  assert.equal(postableTargets([{ role: 'ADMIN', community }], '7').length, 1);
});

test('settings edits retain Slate and text changes require conversion confirmation', () => {
  const original = JSON.stringify([{ children: [{ text: 'Hi ', bold: true }, { type: 'mention', user: 'sam', children: [{ text: '' }] }] }]);
  const draft = postTextDraft(original);
  assert.equal(draft, 'Hi @sam');
  assert.deepEqual(postTextEdit(original, draft), { text: original, losesFormatting: false });
  assert.deepEqual(postTextEdit(original, ' Hi! '), { text: 'Hi!', losesFormatting: true });
  assert.equal(postTextDraft(' @{sam} '), ' @{sam} ');
  assert.deepEqual(postTextEdit('old', ' new '), { text: 'new', losesFormatting: false });
});

test('resetCacheSession clears the cache and invalidates work started before sign-out', () => {
  const { cacheSession, isCacheSession, resetCacheSession } = require('../dist/test-build/lib/api/cache-session.js');
  let cleared = 0;
  const before = cacheSession();
  assert.equal(isCacheSession(before), true);
  resetCacheSession({ clear: () => { cleared += 1; } });
  assert.equal(cleared, 1);
  assert.equal(isCacheSession(before), false);
  assert.equal(isCacheSession(cacheSession()), true);
});

const { wantsReplyFocus } = require('../dist/test-build/features/posts/feed-core.js');

test('wantsReplyFocus reads the thread reply param', () => {
  assert.equal(wantsReplyFocus('1'), true);
  assert.equal(wantsReplyFocus('true'), true);
  assert.equal(wantsReplyFocus(['1']), true);
  assert.equal(wantsReplyFocus(undefined), false);
  assert.equal(wantsReplyFocus('0'), false);
  assert.equal(wantsReplyFocus(''), false);
  assert.equal(wantsReplyFocus([]), false);
});
