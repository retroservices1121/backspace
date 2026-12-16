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

test('upsertIntoPages keeps cached attachments when an edit response omits media', () => {
  const media = [{ path: 'a/b', fileExtension: 'png' }];
  const pages = [{ messages: [{ ...msg('2', '2026-01-01T00:00:02Z'), media }], hasMore: false }];
  const edited = { ...msg('2', '2026-01-01T00:00:02Z'), text: 'edited' };
  const next = core.upsertIntoPages(pages, [edited]);
  assert.equal(next[0].messages[0].text, 'edited');
  assert.deepEqual(next[0].messages[0].media, media);
  // A copy that does carry media (e.g. a refreshed page) wins, even when empty.
  const refreshed = core.upsertIntoPages(pages, [{ ...edited, media: [] }]);
  assert.deepEqual(refreshed[0].messages[0].media, []);
});

const at = (id) => msg(id, `2026-01-01T00:00:${String(id).padStart(2, '0')}Z`);

test('mergeRefreshWindow drops remote deletes judged against the pre-fetch snapshot', () => {
  const pages = [
    { messages: [at('9'), at('8'), at('7'), at('6')], hasMore: true },
    { messages: [at('2')], hasMore: false },
  ];
  // Snapshot before fetching had 8, 7, 6, 2; '9' was sent while the fetch was in flight.
  const snapshot = new Set(['8', '7', '6', '2']);
  // Server window: '7' deleted remotely, '8' edited.
  const fetched = [{ ...at('8'), text: 'edited' }, at('6')];
  const next = core.mergeRefreshWindow(pages, fetched, false, snapshot);
  assert.deepEqual(next[0].messages.map((m) => m.id), ['9', '8', '6']);
  assert.equal(next[0].messages[1].text, 'edited');
  assert.deepEqual(next[1].messages.map((m) => m.id), ['2'], 'older history outside the window is untouched');
});

test('mergeRefreshWindow removes a deleted latest or only message', () => {
  const pages = [{ messages: [at('5'), at('4')], hasMore: false }];
  const latestGone = core.mergeRefreshWindow(pages, [at('4')], true, new Set(['5', '4']));
  assert.deepEqual(latestGone[0].messages.map((m) => m.id), ['4'], 'deleted newest message disappears');
  const onlyGone = core.mergeRefreshWindow([{ messages: [at('5')], hasMore: false }], [], true, new Set(['5']));
  assert.deepEqual(onlyGone[0].messages, [], 'empty thread clears the deleted only message');
  const sentMeanwhile = core.mergeRefreshWindow([{ messages: [at('6'), at('5')], hasMore: false }], [], true, new Set(['5']));
  assert.deepEqual(sentMeanwhile[0].messages.map((m) => m.id), ['6'], 'a send during the fetch survives');
});

test('refreshStep keeps fetching older pages until it reaches the cached history', () => {
  const full = (ids) => ({ messages: ids.map(at), hasMore: true });
  assert.deepEqual(core.refreshStep({ messages: [at('3')], hasMore: false }, '1'), { complete: true });
  assert.deepEqual(core.refreshStep(full(['30', '29']), '10'), { cursor: '29' });
  assert.deepEqual(core.refreshStep(full(['12', '10']), '10'), { reached: true });
  assert.deepEqual(core.refreshStep(full(['12', '11']), undefined), { cursor: '11' }, 'empty cache never counts as reached');
  assert.equal(core.maxId(new Set(['9', '10', '2'])), '10');
  assert.equal(core.minId(['9', '10', '2']), '2');
  assert.equal(core.maxId([]), undefined);
});

test('mergeRefreshWindow with an upper bound only reconciles that older range', () => {
  // Loaded: newest page 30..21 plus an older page 20..11; the server page below lastId=21 lost 15 and edited 12.
  const newest = { messages: ['30', '25', '21'].map(at), hasMore: true };
  const older = { messages: ['20', '15', '12', '11'].map(at), hasMore: true };
  const snapshot = new Set(['30', '25', '21', '20', '15', '12', '11']);
  const edited = { ...at('12'), text: 'edited' };
  const next = core.mergeRefreshWindow([newest, older], [at('20'), edited, at('11')], false, snapshot, '21');
  assert.deepEqual(core.flattenPages(next).map((m) => m.id), ['30', '25', '21', '20', '12', '11']);
  assert.equal(core.flattenPages(next).find((m) => m.id === '12').text, 'edited');
  // Anything newer than the bound is untouched, even if absent from the fetched page.
  assert.deepEqual(next[0].messages.map((m) => m.id), ['30', '25', '21']);
  // Complete (thread start reached): everything below the bound that the server omits is dropped.
  const start = core.mergeRefreshWindow([newest, older], [at('20')], true, snapshot, '21');
  assert.deepEqual(core.flattenPages(start).map((m) => m.id), ['30', '25', '21', '20']);
});

test('refreshStep from a server-confirmed boundary bridges missed messages despite a newer local send', () => {
  // Synced through 10; 25 messages arrived while offline (11..35); the local send 36 is not the boundary.
  const full = (ids) => ({ messages: ids.map(at), hasMore: true });
  assert.deepEqual(core.refreshStep(full(['36', '17']), '10'), { cursor: '17' });
  assert.deepEqual(core.refreshStep(full(['16', '10']), '10'), { reached: true });
});

test('replaceWithWindow restarts history from the fetched window without gaps', () => {
  const current = [{ messages: [at('41'), at('5'), at('4')], hasMore: true }];
  const fetchedPages = [{ messages: [at('40'), at('39')], hasMore: true }, { messages: [at('38'), at('37')], hasMore: true }];
  const next = core.replaceWithWindow(current, fetchedPages, new Set(['5', '4']));
  assert.deepEqual(next.map((page) => page.messages.map((m) => m.id)), [['41', '40', '39'], ['38', '37']]);
  assert.equal(next[1].hasMore, true, 'pagination continues from the window');
  assert.deepEqual([...core.loadedIds(current)].sort(), ['4', '41', '5']);
});

test('attachmentKind and messageSummary describe media-only messages', () => {
  assert.equal(core.attachmentKind({ path: 'a/b.JPG' }), 'image');
  assert.equal(core.attachmentKind({ path: 'a/b', fileExtension: 'png' }), 'image');
  assert.equal(core.attachmentKind({ path: 'a/b.mov' }), 'video');
  assert.equal(core.attachmentKind({ path: 'a/b.pdf' }), 'file');
  assert.equal(core.messageSummary({ text: '', media: [{ path: 'x.png' }] }), 'Photo');
  assert.equal(core.messageSummary({ text: '', media: [{ path: 'x.png' }, { path: 'y.jpg' }] }), '2 photos');
  assert.equal(core.messageSummary({ text: '', media: [{ path: 'x.mp4' }] }), 'Video');
  assert.equal(core.messageSummary({ text: '', media: [{ path: 'x.png' }, { path: 'y.pdf' }] }), '2 attachments');
  assert.equal(core.messageSummary({ text: 'hi', media: [{ path: 'x.png' }] }), 'hi');
  assert.equal(core.messageSummary({ text: '' }), '');
  const convo = { id: '9', members: [ME, ADA], messages: [{ ...msg('1', '2026-01-01T00:00:00Z', '2', ''), media: [{ host: 'R2', path: 'p.png' }] }] };
  assert.equal(core.conversationPreview(convo, '1'), 'Photo');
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
  // The server paginates by descending id: an out-of-order timestamp never moves the cursor.
  const skewed = { messages: [msg('10', '2026-01-01T00:00:01Z'), msg('11', '2026-01-01T00:00:09Z'), msg('9', '2026-01-01T00:00:05Z')], hasMore: true };
  assert.equal(core.nextCursor(skewed), '9');
});

test('repartitionPages re-chunks by descending id with lastId params', () => {
  const conversation = { id: '9' };
  const ids = (page) => page.messages.map((m) => m.id);
  // Newest page grew to 5 messages via realtime (page size 2); older page holds 2 and 1.
  const grown = [
    { conversation, messages: ['7', '6', '5', '4', '3'].map((id) => msg(id, `2026-01-01T00:00:0${id}Z`)), hasMore: true },
    { conversation, messages: ['2', '1'].map((id) => msg(id, `2026-01-01T00:00:0${id}Z`)), hasMore: false },
  ];
  const { pages, pageParams } = core.repartitionPages(grown, 2);
  assert.deepEqual(pages.map(ids), [['7', '6'], ['5', '4'], ['3', '2'], ['1']]);
  assert.deepEqual(pageParams, [undefined, '6', '4', '2']);
  assert.deepEqual(pages.map((page) => page.hasMore), [true, true, true, false]);
  assert.equal(pages[0].conversation, conversation);
  // Every loaded page now matches what the server returns for its lastId (newest refresh covers page 0).
  assert.equal(core.nextCursor(pages[0]), pageParams[1]);
  // Duplicates across pages collapse; the last page keeps its own hasMore.
  const dup = core.repartitionPages([{ messages: [msg('3', 'a'), msg('2', 'b')], hasMore: true }, { messages: [msg('2', 'b')], hasMore: true }], 5);
  assert.deepEqual(dup.pages.map(ids), [['3', '2']]);
  assert.equal(dup.pages[0].hasMore, true);
  const empty = core.repartitionPages([{ messages: [], hasMore: false }], 20);
  assert.deepEqual(empty.pages.map(ids), [[]]);
  assert.deepEqual(empty.pageParams, [undefined]);
  assert.deepEqual(core.repartitionPages([], 20), { pages: [], pageParams: [] });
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

test('memberCountLabel and memberHandles', () => {
  assert.equal(core.memberCountLabel(1), '1 member');
  assert.equal(core.memberCountLabel(3), '3 members');
  assert.equal(core.memberHandles([ADA, { username: '' }, BOB]), '@ada @bob');
  assert.equal(core.displayName({ username: '' }), 'Backspace member');
});

test('older reconciliation resumes above deleted boundaries without skipping history', () => {
  const ids = new Set(['101', '99', '95', '94']);
  assert.equal(core.reconcileCursor(ids, '99'), '99');
  assert.equal(core.reconcileCursor(ids, '96'), '99');
  assert.equal(core.reconcileCursor(ids, '102'), undefined);
});

test('isMembershipLoss treats 403/404 as definitive and everything else as transient', () => {
  assert.equal(core.isMembershipLoss({ status: 404 }), true);
  assert.equal(core.isMembershipLoss({ status: 403 }), true);
  assert.equal(core.isMembershipLoss({ status: 500 }), false);
  assert.equal(core.isMembershipLoss({ status: 401 }), false);
  assert.equal(core.isMembershipLoss(new Error('offline')), false);
  assert.equal(core.isMembershipLoss(null), false);
  assert.equal(core.isMembershipLoss(undefined), false);
});

test('isRefreshCurrent drops refreshes that raced a local mutation', () => {
  assert.equal(core.isRefreshCurrent(3, 3), true);
  assert.equal(core.isRefreshCurrent(3, 4), false);
});

test('appendOlderPage merges into the current cache, keeping sends/edits/deletes made while loading', () => {
  // Snapshot when "load older" started: newest page 6..5, older page 4..3, more history below 3.
  const atStart = [
    { messages: [msg('6', '2026-01-01T00:00:06Z'), msg('5', '2026-01-01T00:00:05Z')], hasMore: true },
    { messages: [msg('4', '2026-01-01T00:00:04Z'), msg('3', '2026-01-01T00:00:03Z')], hasMore: true },
  ];
  const cursor = core.nextCursor(atStart[atStart.length - 1]);
  assert.equal(cursor, '3');
  // While the older page is in flight: a send (7), an edit (5) and a delete (4) land in the cache.
  let current = core.upsertIntoPages(atStart, [msg('7', '2026-01-01T00:00:07Z', '1'), { ...msg('5', '2026-01-01T00:00:05Z'), text: 'edited' }]);
  current = core.removeFromPages(current, '4');
  const older = { messages: [msg('2', '2026-01-01T00:00:02Z'), msg('1', '2026-01-01T00:00:01Z')], hasMore: false };
  const merged = core.appendOlderPage(current, older, cursor);
  const flat = core.flattenPages(merged);
  assert.deepEqual(flat.map((m) => m.id), ['7', '6', '5', '3', '2', '1']);
  assert.equal(flat.find((m) => m.id === '5').text, 'edited');
  const { pages } = core.repartitionPages(merged, 2);
  assert.equal(pages[pages.length - 1].hasMore, false);
});

test('appendOlderPage still appends when the oldest loaded message was deleted meanwhile', () => {
  const pages = [{ messages: [msg('5', 'a'), msg('3', 'b')], hasMore: true }];
  const current = core.removeFromPages(pages, '3');
  const merged = core.appendOlderPage(current, { messages: [msg('2', 'c')], hasMore: true }, '3');
  assert.deepEqual(core.flattenPages(merged).map((m) => m.id), ['5', '2']);
});

test('appendOlderPage drops a response once history already ends or extends below the cursor', () => {
  const ended = [{ messages: [msg('5', 'a'), msg('3', 'b')], hasMore: false }];
  assert.equal(core.appendOlderPage(ended, { messages: [msg('2', 'c')], hasMore: false }, '3'), null);
  const extended = [{ messages: [msg('5', 'a'), msg('3', 'b')], hasMore: true }, { messages: [msg('2', 'c')], hasMore: true }];
  assert.equal(core.appendOlderPage(extended, { messages: [msg('2', 'c')], hasMore: true }, '3'), null);
});
