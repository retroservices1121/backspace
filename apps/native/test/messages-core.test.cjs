// Direct-message rules tests. Runs against the CommonJS build of src/features/messages/messages-core.ts
// (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const core = require('../dist/test-build/features/messages/messages-core.js');

const ME = { id: '1', username: 'me', name: 'Me' };
const ADA = { id: '2', username: 'ada', name: 'Ada Lovelace' };
const BOB = { id: '3', username: 'bob', name: '' };
const CY = { id: '4', username: 'cy', name: 'Cy' };
const DEE = { id: '5', username: 'dee', name: 'Dee' };

const msg = (id, createdAt, authorId = '2', text = `m${id}`) => ({ id, createdAt, authorId, text, conversationId: '9' });

test('conversationTopic matches web buildSubscriptionChannel', () => {
  assert.equal(core.conversationTopic('42'), 'conversation[42]');
  assert.equal(core.DM_MESSAGE_EVENT, 'message');
});

test('compareIds orders BigInt strings numerically', () => {
  assert.ok(core.compareIds('10', '9') > 0);
  assert.ok(core.compareIds('9', '10') < 0);
  assert.equal(core.compareIds('007', '7'), 0);
  assert.ok(core.compareIds('9223372036854775807', '9223372036854775806') > 0);
});

test('flattenPages dedupes and sorts newest first (createdAt, then id)', () => {
  const pages = [
    { messages: [msg('3', '2026-01-01T00:00:03Z'), msg('2', '2026-01-01T00:00:02Z')], hasMore: true },
    { messages: [msg('2', '2026-01-01T00:00:02Z'), msg('1', '2026-01-01T00:00:01Z')], hasMore: false },
  ];
  assert.deepEqual(core.flattenPages(pages).map((m) => m.id), ['3', '2', '1']);
  const tie = [{ messages: [msg('10', '2026-01-01T00:00:00Z'), msg('11', '2026-01-01T00:00:00Z')], hasMore: false }];
  assert.deepEqual(core.flattenPages(tie).map((m) => m.id), ['11', '10']);
  assert.deepEqual(core.flattenPages(undefined), []);
});

test('upsertIntoPages replaces edits in place and adds new messages to the newest page', () => {
  const pages = [
    { messages: [msg('3', '2026-01-01T00:00:03Z')], hasMore: true, conversation: { id: '9' } },
    { messages: [msg('2', '2026-01-01T00:00:02Z')], hasMore: false, conversation: { id: '9' } },
  ];
  const edited = { ...msg('2', '2026-01-01T00:00:02Z'), text: 'edited' };
  const next = core.upsertIntoPages(pages, [edited, msg('4', '2026-01-01T00:00:04Z')]);
  assert.deepEqual(next[0].messages.map((m) => m.id), ['4', '3']);
  assert.equal(next[1].messages[0].text, 'edited');
  assert.equal(next[0].hasMore, true, 'cursor flags are untouched');
  assert.deepEqual(next[0].conversation, { id: '9' }, 'extra page fields survive');
  assert.equal(pages[1].messages[0].text, 'm2', 'input is not mutated');
  assert.deepEqual(core.upsertIntoPages([], [msg('1', '2026-01-01T00:00:00Z')]), []);
});

test('mergeNewestPage drops remote deletes inside the fetched window only', () => {
  const pages = [
    { messages: [msg('9', '2026-01-01T00:00:09Z'), msg('8', '2026-01-01T00:00:08Z'), msg('7', '2026-01-01T00:00:07Z'), msg('6', '2026-01-01T00:00:06Z')], hasMore: true },
    { messages: [msg('2', '2026-01-01T00:00:02Z')], hasMore: false },
  ];
  // Fetched before '9' was sent; '7' was deleted remotely; '8' was edited.
  const latest = [{ ...msg('8', '2026-01-01T00:00:08Z'), text: 'edited' }, msg('6', '2026-01-01T00:00:06Z')];
  const next = core.mergeNewestPage(pages, latest);
  assert.deepEqual(next[0].messages.map((m) => m.id), ['9', '8', '6']);
  assert.equal(next[0].messages[1].text, 'edited');
  assert.deepEqual(next[1].messages.map((m) => m.id), ['2'], 'older pages outside the window are untouched');
  assert.equal(core.mergeNewestPage(pages, [])[0].messages.length, 4, 'empty fetch removes nothing');
});

test('removeFromPages drops the message from every page', () => {
  const pages = [{ messages: [msg('2', 'x'), msg('1', 'y')], hasMore: false }];
  assert.deepEqual(core.removeFromPages(pages, '2')[0].messages.map((m) => m.id), ['1']);
});

test('nextCursor is the oldest id while the server had more', () => {
  const page = { messages: [msg('5', '2026-01-01T00:00:05Z'), msg('4', '2026-01-01T00:00:04Z')], hasMore: true };
  assert.equal(core.nextCursor(page), '4');
  // Realtime inserts on the newest page keep the cursor at the original oldest message.
  const grown = core.upsertIntoPages([page], [msg('6', '2026-01-01T00:00:06Z')])[0];
  assert.equal(core.nextCursor(grown), '4');
  assert.equal(core.nextCursor({ ...page, hasMore: false }), undefined);
  assert.equal(core.nextCursor({ messages: [], hasMore: true }), undefined);
  assert.equal(core.nextCursor(undefined), undefined);
});

test('sortConversations puts the most recent activity first', () => {
  const quiet = { id: '1', createdAt: '2026-01-05T00:00:00Z', members: [], messages: [] };
  const busy = { id: '2', createdAt: '2026-01-01T00:00:00Z', members: [], messages: [msg('1', '2026-01-06T00:00:00Z')] };
  const fresh = { id: '3', createdAt: '2026-01-04T00:00:00Z', members: [] };
  assert.deepEqual(core.sortConversations([quiet, busy, fresh]).map((c) => c.id), ['2', '1', '3']);
});

test('conversationTitle uses the name, else the other members', () => {
  assert.equal(core.conversationTitle({ id: '1', name: ' Crew ', members: [ME, ADA] }, '1'), 'Crew');
  assert.equal(core.conversationTitle({ id: '1', members: [ME, ADA] }, '1'), 'Ada Lovelace');
  assert.equal(core.conversationTitle({ id: '1', members: [ME, BOB] }, '1'), '@bob');
  assert.equal(core.conversationTitle({ id: '1', members: [ME, ADA, BOB] }, '1'), 'Ada Lovelace, @bob');
  assert.equal(core.conversationTitle({ id: '1', members: [ME, ADA, BOB, CY, DEE] }, '1'), 'Ada Lovelace, @bob +2');
  assert.equal(core.conversationTitle({ id: '1', members: [ME] }, '1'), 'New conversation');
});

test('conversationPreview shows the latest message with the author', () => {
  const base = { id: '1', members: [ME, ADA] };
  assert.equal(core.conversationPreview({ ...base, messages: [] }, '1'), '@ada');
  assert.equal(core.conversationPreview({ ...base, members: [ME] }, '1'), 'No messages yet');
  const rich = JSON.stringify([{ type: 'paragraph', children: [{ text: 'hello' }] }, { type: 'paragraph', children: [{ text: 'there' }] }]);
  assert.equal(core.conversationPreview({ ...base, messages: [msg('1', '2026-01-01T00:00:00Z', '2', rich)] }, '1'), 'hello there');
  assert.equal(core.conversationPreview({ ...base, messages: [msg('1', '2026-01-01T00:00:00Z', '1', 'yo')] }, '1'), 'You: yo');
  const group = { id: '1', members: [ME, ADA, BOB], messages: [msg('1', '2026-01-01T00:00:00Z', '3', 'hey')] };
  assert.equal(core.conversationPreview(group, '1'), 'bob: hey');
});

test('findDirectConversation reuses a 1:1 with the same person only', () => {
  const direct = { id: 'a', members: [ME, ADA] };
  const group = { id: 'b', members: [ME, ADA, BOB] };
  assert.equal(core.findDirectConversation([group, direct], '1', '2'), direct);
  assert.equal(core.findDirectConversation([group], '1', '2'), undefined);
  assert.equal(core.findDirectConversation([direct], null, '2'), undefined);
});

test('isOwnMessage and isContinuation', () => {
  assert.equal(core.isOwnMessage({ authorId: '1' }, '1'), true);
  assert.equal(core.isOwnMessage({ authorId: '1' }, null), false);
  const older = msg('1', '2026-01-01T00:00:00Z');
  assert.equal(core.isContinuation(msg('2', '2026-01-01T00:04:00Z'), older), true);
  assert.equal(core.isContinuation(msg('2', '2026-01-01T00:06:00Z'), older), false);
  assert.equal(core.isContinuation(msg('2', '2026-01-01T00:01:00Z', '3'), older), false);
  assert.equal(core.isContinuation(older, undefined), false);
});

test('picker helpers', () => {
  assert.equal(core.normalizeSearchQuery('  @@ada '), 'ada');
  assert.deepEqual(core.filterCandidates([ME, ADA, BOB, { id: '7', username: '' }], '1', ['3']).map((u) => u.id), ['2']);
  const picked = core.toggleSelection([], ADA);
  assert.deepEqual(picked.map((u) => u.id), ['2']);
  assert.deepEqual(core.toggleSelection(picked, ADA), []);
  assert.equal(core.addMembersError([]), null);
  assert.equal(core.addMembersError(['ada', 'bob']), 'Could not add @ada, @bob. Try again.');
});

test('plainText and toRichText round-trip', () => {
  assert.equal(core.plainText(core.toRichText('a\r\nb ')), 'a\nb');
  assert.equal(core.plainText('[not json'), '[not json');
  assert.equal(core.plainText('[1,2]'), '[1,2]');
  assert.equal(core.plainText('plain'), 'plain');
  // Plain text that happens to be valid JSON (not Slate nodes) is preserved, not rendered empty.
  assert.equal(core.plainText('{"a":1}'), '{"a":1}');
  assert.equal(core.plainText('[{"a":1}]'), '[{"a":1}]');
  assert.equal(core.plainText('[]'), '[]');
  assert.equal(core.plainText('{}'), '{}');
  assert.equal(core.plainText('[{"type":"paragraph","children":[]}]'), '[{"type":"paragraph","children":[]}]');
  assert.equal(core.plainText('[{"type":"paragraph","children":[{"text":"hi"},{"type":"link","children":[{"text":" there"}]}]}]'), 'hi there');
  assert.equal(core.plainText('{"text":"leaf"}'), 'leaf');
  const many = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
  assert.equal(core.plainText(core.toRichText(many)), many, 'long multi-paragraph messages still parse');
});

test('formatListTime', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  assert.equal(core.formatListTime('2026-06-15T11:59:40Z', now), 'now');
  assert.equal(core.formatListTime('2026-06-15T11:55:00Z', now), '5m');
  assert.equal(core.formatListTime('2026-06-15T09:00:00Z', now), '3h');
  assert.equal(core.formatListTime('2026-06-13T12:00:00Z', now), '2d');
  assert.match(core.formatListTime('2026-03-04T12:00:00Z', now), /^Mar \d+$/);
  assert.match(core.formatListTime('2025-03-04T12:00:00Z', now), /^Mar \d+, 2025$/);
  assert.equal(core.formatListTime('nope', now), '');
  assert.equal(core.formatListTime(undefined, now), '');
});

test('formatMessageTime', () => {
  const now = new Date(2026, 5, 15, 18, 0);
  assert.equal(core.formatMessageTime(new Date(2026, 5, 15, 15, 4).toISOString(), now), '3:04 PM');
  assert.equal(core.formatMessageTime(new Date(2026, 5, 14, 0, 5).toISOString(), now), 'Yesterday 12:05 AM');
  assert.equal(core.formatMessageTime(new Date(2026, 2, 4, 9, 0).toISOString(), now), 'Mar 4, 9:00 AM');
  assert.equal(core.formatMessageTime(new Date(2025, 2, 4, 9, 0).toISOString(), now), 'Mar 4, 2025');
  assert.equal(core.formatMessageTime('bad', now), '');
});

test('mediaUrl resolves R2 and https URL hosts only', () => {
  assert.equal(core.mediaUrl({ host: 'R2', path: '/avatars/a.png' }, 'https://cdn.example/'), 'https://cdn.example/avatars/a.png');
  assert.equal(core.mediaUrl({ host: 'R2', path: 'a.png' }, undefined), null);
  assert.equal(core.mediaUrl({ host: 'URL', path: 'https://x.example/a.png' }, undefined), 'https://x.example/a.png');
  assert.equal(core.mediaUrl({ host: 'URL', path: 'http://x.example/a.png' }, undefined), null);
  assert.equal(core.mediaUrl({ host: 'FIREBASE', path: 'a.png' }, 'https://cdn.example'), null);
  assert.equal(core.mediaUrl(null, 'https://cdn.example'), null);
});

test('memberCountLabel and memberHandles', () => {
  assert.equal(core.memberCountLabel(1), '1 member');
  assert.equal(core.memberCountLabel(3), '3 members');
  assert.equal(core.memberHandles([ADA, { username: '' }, BOB]), '@ada @bob');
  assert.equal(core.displayName({ username: '' }), 'Backspace member');
});
