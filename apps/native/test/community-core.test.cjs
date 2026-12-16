// Community rules tests. Runs against the CommonJS build of src/features/communities/community-core.ts
// (see tsconfig.test.json).
'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const core = require('../dist/test-build/features/communities/community-core.js');

const me = { id: '7', uuid: 'u-me' };
const member = (role, uuid, id) => ({ role, userId: id, user: { uuid, id } });

test('hasPermission follows the Prisma enum order and fails closed on unknown roles', () => {
  assert.equal(core.hasPermission('OWNER', 'ADMIN'), true);
  assert.equal(core.hasPermission('MEMBER', 'MEMBER'), true);
  assert.equal(core.hasPermission('MEMBER', 'SUBSCRIBER'), false);
  assert.equal(core.hasPermission('EVERYONE', 'NONE'), true, 'NONE is the database spelling of EVERYONE');
  assert.equal(core.hasPermission('BLOCKED', 'EVERYONE'), false);
  assert.equal(core.hasPermission('OWNER', 'SOMETHING_NEW'), false);
  assert.equal(core.hasPermission(undefined, 'EVERYONE'), false);
  assert.equal(core.permissionLabel('SUBSCRIBER'), 'Subscriber');
});

test('roleFor finds the caller by uuid, then id, and defaults to EVERYONE', () => {
  const members = [member('OWNER', 'u-owner', '1'), member('MODERATOR', 'u-me', '7')];
  assert.equal(core.roleFor(members, me), 'MODERATOR');
  assert.equal(core.roleFor([{ role: 'ADMIN', userId: '7' }], { id: '7' }), 'ADMIN');
  assert.equal(core.roleFor(members, { uuid: 'someone-else' }), 'EVERYONE');
  assert.equal(core.roleFor(undefined, me), 'EVERYONE');
  assert.equal(core.isMemberOf({ uuid: 'c', members }, me), true);
  assert.equal(core.isMemberOf({ uuid: 'c', members }, null), false);
});

test('ownerId is authoritative for ownership and role', () => {
  const ownerOnly = { uuid: 'o', ownerId: '7', members: [] };
  assert.equal(core.ownsCommunity(ownerOnly, me), true);
  assert.equal(core.communityRole(ownerOnly, me), 'OWNER');
  assert.equal(core.isMemberOf(ownerOnly, me), true);
  const legacy = { uuid: 'l', ownerId: '1', members: [member('OWNER', 'u-me', '7')] };
  assert.equal(core.ownsCommunity(legacy, me), false);
  assert.equal(core.communityRole(legacy, me), 'EVERYONE');
  assert.equal(core.isMemberOf(legacy, me), true);
  assert.equal(core.findOwnedCommunity([legacy], me), undefined);
  const banned = { uuid: 'b', ownerId: '1', members: [member('BLOCKED', 'u-me', '7')] };
  assert.equal(core.communityRole(banned, me), 'BLOCKED');
  assert.equal(core.isMemberOf(banned, me), true);
  assert.equal(core.communityRole({ uuid: 'n', ownerId: '1', members: [] }, me), 'EVERYONE');
});

test('findOwnedCommunity uses ownerId or the OWNER role', () => {
  const a = { uuid: 'a', ownerId: '1', members: [member('MEMBER', 'u-me', '7')] };
  const b = { uuid: 'b', ownerId: '7', members: [] };
  const c = { uuid: 'c', members: [member('OWNER', 'u-me', '7')] };
  assert.equal(core.findOwnedCommunity([a, b], me).uuid, 'b');
  assert.equal(core.findOwnedCommunity([a, c], me).uuid, 'c');
  assert.equal(core.findOwnedCommunity([a], me), undefined);
  const archived = { ...b, archivedAt: '2025-01-01T00:00:00Z' };
  assert.equal(core.findOwnedCommunity([archived], me), undefined);
  assert.equal(core.findOwnedCommunity([archived, c], me), c);
});

test('sortChannels follows channelOrder, appends the rest by name and hides hidden rooms from members', () => {
  const ch = (uuid, name, hidden) => ({ uuid, name, hidden, readPermission: 'EVERYONE' });
  const channels = [ch('1', 'zeta'), ch('2', 'general'), ch('3', 'alpha'), ch('4', 'secret', true)];
  assert.deepEqual(core.sortChannels(channels, ['2', 'missing', '1'], 'MEMBER').map((c) => c.uuid), ['2', '1', '3']);
  assert.deepEqual(core.sortChannels(channels, null, 'ADMIN').map((c) => c.uuid), ['3', '2', '4', '1']);
  assert.deepEqual(core.sortChannels(undefined, ['1'], 'OWNER'), []);
});

test('channelAccess locks subscriber rooms with a neutral notice and explains read-only rooms', () => {
  assert.equal(core.channelAccess({ uuid: 'x', name: 'room', readPermission: 'BLOCKED' }, 'BLOCKED').canRead, false);
  const sub = core.channelAccess({ uuid: 'x', name: 'vip', type: 'CHAT', readPermission: 'SUBSCRIBER', writePermission: 'SUBSCRIBER' }, 'MEMBER');
  assert.equal(sub.canRead, false);
  assert.equal(sub.locked, 'subscriber');
  assert.equal(sub.title, 'Not available in the app');
  assert.doesNotMatch(sub.message, /subscribe now|buy|purchase|http/i);

  const mods = core.channelAccess({ uuid: 'x', name: 'mods', readPermission: 'MODERATOR' }, 'MEMBER');
  assert.equal(mods.locked, 'rank');
  assert.match(mods.message, /Moderator/);

  const announcements = core.channelAccess({ uuid: 'x', name: 'news', type: 'CHAT', readPermission: 'EVERYONE', writePermission: 'ADMIN' }, 'MEMBER');
  assert.equal(announcements.canRead, true);
  assert.equal(announcements.canWrite, false);
  assert.match(announcements.message, /Admin/);

  const notJoined = core.channelAccess({ uuid: 'x', name: 'general', type: 'CHAT', readPermission: 'EVERYONE', writePermission: 'MEMBER' }, 'EVERYONE');
  assert.equal(notJoined.canWrite, false);
  assert.match(notJoined.message, /Join this community/);

  const posts = core.channelAccess({ uuid: 'x', name: 'library', type: 'LIBRARY', readPermission: 'EVERYONE', writePermission: 'EVERYONE' }, 'OWNER');
  assert.equal(posts.canWrite, false);

  const open = core.channelAccess({ uuid: 'x', name: 'general', type: 'CHAT', readPermission: 'EVERYONE', writePermission: 'EVERYONE' }, 'MEMBER');
  assert.deepEqual([open.canRead, open.canWrite, open.message], [true, true, null]);
});

test('channelTopic matches the web Ably topic', () => {
  assert.equal(core.channelTopic('abc-123'), 'channel[abc-123]');
  assert.equal(core.CHANNEL_MESSAGE_EVENT, 'message');
});

const msg = (id, minute, authorId = '1') => ({ id: String(id), uuid: `m${id}`, createdAt: new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString(), authorId });

test('flattenMessages dedupes overlapping pages and orders newest first', () => {
  const pages = [[msg(5, 5), msg(4, 4)], [msg(4, 4), msg(3, 3)]];
  assert.deepEqual(core.flattenMessages(pages).map((m) => m.id), ['5', '4', '3']);
  assert.deepEqual(core.flattenMessages(undefined), []);
});

test('flattenMessages breaks timestamp ties by BigInt id', () => {
  const a = { ...msg(9, 1), uuid: 'a' };
  const b = { ...msg(10, 1), uuid: 'b' };
  assert.deepEqual(core.flattenMessages([[a, b]]).map((m) => m.id), ['10', '9']);
});

test('nextLastId returns the oldest id of a full page and stops on a short page', () => {
  const page = [msg(3, 3), msg(1, 1), msg(2, 2)];
  assert.equal(core.nextLastId(page, 3), '1');
  assert.equal(core.nextLastId(page, 20), undefined);
});

test('upsertMessages inserts new messages into the newest page, replaces edits and ignores echoes', () => {
  const pages = [[msg(2, 2), msg(1, 1)]];
  const inserted = core.upsertMessages(pages, [msg(3, 3)]);
  assert.deepEqual(inserted[0].map((m) => m.id), ['3', '2', '1']);
  assert.notEqual(inserted, pages);

  const edited = { ...msg(2, 2), text: 'edited' };
  const replaced = core.upsertMessages(inserted, [edited]);
  assert.equal(replaced[0][1], edited);
  assert.equal(replaced[0].length, 3);

  assert.equal(core.upsertMessages(replaced, [replaced[0][0]]), replaced, 'an identical echo changes nothing');
  assert.deepEqual(core.upsertMessages([], [msg(1, 1)]).map((p) => p.length), [1]);
});

test('local deletions preserve older history and move a deleted cursor to a surviving row', () => {
  const messages = Array.from({ length: 20 }, (_, i) => msg(20 - i, 20 - i));
  const [shortened] = core.removeMessage([{ messages, hasMore: true }], 'm10');
  assert.equal(shortened.messages.length, 19);
  assert.equal(core.nextMessageCursor(shortened), '1');
  const [withoutCursor] = core.removeMessage([shortened], 'm1');
  assert.equal(core.nextMessageCursor(withoutCursor), '2');
  assert.equal(core.nextMessageCursor({ messages, hasMore: false }), undefined);
});

test('isContinuation groups messages from one author within five minutes', () => {
  assert.equal(core.isContinuation(msg(2, 3), msg(1, 1)), true);
  assert.equal(core.isContinuation(msg(2, 9), msg(1, 1)), false);
  assert.equal(core.isContinuation(msg(2, 2, '2'), msg(1, 1, '1')), false);
  assert.equal(core.isContinuation(msg(2, 2), undefined), false);
});

test('plainText reads Slate JSON and legacy strings; toRichText round-trips', () => {
  const slate = JSON.stringify([
    { type: 'paragraph', children: [{ text: 'hi ' }, { type: 'mention', user: 'ana', children: [{ text: '@ana' }] }, { text: '!' }] },
    { type: 'paragraph', children: [{ text: 'second line' }] },
  ]);
  assert.equal(core.plainText(slate), 'hi @ana!\nsecond line');
  assert.equal(core.plainText('just text'), 'just text');
  assert.equal(core.plainText('[not json'), '[not json');
  assert.equal(core.plainText('[1, 2]'), '[1, 2]');
  assert.equal(core.plainText('{"price":42}'), '{"price":42}', 'plain JSON objects are not Slate');
  assert.equal(core.plainText('[{"a":1}]'), '[{"a":1}]');
  assert.equal(core.plainText('[{"children":[{"price":42}]}]'), '[{"children":[{"price":42}]}]');
  assert.equal(core.plainText('[]'), '[]');
  const rich = core.toRichText('  one\r\ntwo  ');
  assert.deepEqual(JSON.parse(rich), [{ type: 'paragraph', children: [{ text: 'one' }] }, { type: 'paragraph', children: [{ text: 'two' }] }]);
  assert.equal(core.plainText(rich), 'one\ntwo');
});

test('communityInitials matches web getAcronym (upper-cased)', () => {
  assert.equal(core.communityInitials('Macro Heads Club Extra'), 'MHC');
  assert.equal(core.communityInitials('Backspace'), 'BA');
  assert.equal(core.communityInitials('  '), '');
});

test('formatMemberCount abbreviates and pluralises', () => {
  assert.equal(core.formatMemberCount(1), '1 member');
  assert.equal(core.formatMemberCount(999), '999 members');
  assert.equal(core.formatMemberCount(1000), '1K members');
  assert.equal(core.formatMemberCount(1540), '1.5K members');
  assert.equal(core.formatMemberCount(2_300_000), '2.3M members');
  assert.equal(core.formatMemberCount(-3), '0 members');
});

test('formatMessageTime shows time today, Yesterday, a date this year, and the year otherwise', () => {
  const now = new Date(2026, 4, 10, 18, 0);
  assert.equal(core.formatMessageTime(new Date(2026, 4, 10, 15, 7).toISOString(), now), '3:07 PM');
  assert.equal(core.formatMessageTime(new Date(2026, 4, 10, 0, 5).toISOString(), now), '12:05 AM');
  assert.equal(core.formatMessageTime(new Date(2026, 4, 9, 9, 30).toISOString(), now), 'Yesterday 9:30 AM');
  assert.equal(core.formatMessageTime(new Date(2026, 2, 4, 15, 7).toISOString(), now), 'Mar 4, 3:07 PM');
  assert.equal(core.formatMessageTime(new Date(2025, 2, 4, 15, 7).toISOString(), now), 'Mar 4, 2025');
  assert.equal(core.formatMessageTime('nope', now), '');
});

test('validateCommunityForm mirrors POST /community limits', () => {
  assert.match(core.validateCommunityForm(' a ', ''), /2–60/);
  assert.match(core.validateCommunityForm('x'.repeat(61), ''), /2–60/);
  assert.match(core.validateCommunityForm('Macro', 'x'.repeat(501)), /500/);
  assert.equal(core.validateCommunityForm('Macro Heads', 'desc'), null);
});

test('discoverable hides communities the caller already joined', () => {
  assert.deepEqual(core.discoverable([{ uuid: 'a' }, { uuid: 'b' }], [{ uuid: 'b' }]).map((c) => c.uuid), ['a']);
  assert.deepEqual(core.discoverable(undefined, undefined), []);
});

test('mediaUrl resolves R2 and https URL hosts only', () => {
  assert.equal(core.mediaUrl({ host: 'R2', path: '/community/a.png' }, 'https://media.example/'), 'https://media.example/community/a.png');
  assert.equal(core.mediaUrl({ host: 'R2', path: 'a.png' }, undefined), null);
  assert.equal(core.mediaUrl({ host: 'URL', path: 'https://x.test/a.png' }, undefined), 'https://x.test/a.png');
  assert.equal(core.mediaUrl({ host: 'URL', path: 'javascript:alert(1)' }, undefined), null);
  assert.equal(core.mediaUrl({ host: 'FIREBASE', path: 'a.png' }, 'https://m'), null);
  assert.equal(core.mediaUrl(null, 'https://m'), null);
});

test('membership rollback preserves concurrent joins, leaves and refreshed rows', () => {
  const a = { uuid: 'a', optimistic: true };
  const b = { uuid: 'b' };
  const c = { uuid: 'c' };
  assert.deepEqual(core.rollbackMembership([a, b], 'a', undefined, -1), [b]);
  assert.deepEqual(core.rollbackMembership([a], 'c', c, 0), [c, a]);
  assert.deepEqual(core.rollbackMembership([b], 'b', undefined, -1), [b]);
  assert.deepEqual(core.rollbackMembership([b], 'b', b, 0), [b]);
  assert.equal(core.rollbackMembership(undefined, 'c', c, 0), undefined);
});

test('fetchUntilCached walks back until it reaches cached messages, or reports a gap at the cap', async () => {
  const m = (id) => ({ id: String(id), uuid: `m${id}`, createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, id)).toISOString() });
  // Server history: ids 1..50, pages of 10, newest first, `lastId` exclusive.
  const all = Array.from({ length: 50 }, (_, i) => m(i + 1)).reverse();
  const calls = [];
  const fetchPage = async (lastId) => {
    calls.push(lastId);
    const start = lastId ? all.findIndex((x) => x.id === lastId) + 1 : 0;
    return all.slice(start, start + 10);
  };
  // Cache holds 1..15: pages 50..41, 40..31, 30..21, 20..11 → the fourth page overlaps.
  const cached = new Set(all.filter((x) => Number(x.id) <= 15).map((x) => x.uuid));
  const bridged = await core.fetchUntilCached(fetchPage, cached, 10);
  assert.equal(bridged.connected, true);
  assert.deepEqual(calls, [undefined, '41', '31', '21']);
  assert.equal(bridged.messages.length, 40);

  calls.length = 0;
  const gap = await core.fetchUntilCached(fetchPage, cached, 10, 2);
  assert.equal(gap.connected, false);
  assert.equal(gap.messages.length, 20);
  assert.deepEqual(calls, [undefined, '41']);

  const quiet = await core.fetchUntilCached(fetchPage, new Set(['m50']), 10);
  assert.equal(quiet.connected, true);
  assert.equal(quiet.messages.length, 10);

  const short = await core.fetchUntilCached(async () => [m(1)], new Set(['other']), 10);
  assert.equal(short.connected, true, 'a short page is the start of history');
  assert.equal(short.hasMore, false);
  assert.equal(gap.hasMore, true, 'a capped walk leaves older history to page');

  // An empty cached room cannot be merged into: replace it and keep paging while pages are full.
  calls.length = 0;
  const empty = await core.fetchUntilCached(fetchPage, new Set(), 10);
  assert.deepEqual(calls, [undefined]);
  assert.equal(empty.connected, false);
  assert.equal(empty.hasMore, true);
  assert.equal(empty.messages.length, 10);
  const emptyShort = await core.fetchUntilCached(async () => [m(1)], new Set(), 10);
  assert.equal(emptyShort.hasMore, false);
});

test('isPostMessage flags the chat copy of community posts', () => {
  assert.equal(core.isPostMessage({ post: { uuid: 'p1' } }), true);
  assert.equal(core.isPostMessage({ post: null }), false);
  assert.equal(core.isPostMessage({}), false);
});

test('only the actual owner can manage admins, even without an owner membership', () => {
  const community = { uuid: 'c', ownerId: me.id, members: [] };
  assert.equal(core.adminRole(community, me), 'OWNER');
  assert.ok(core.roleOptions(community, me, member('MEMBER', 'other', '8')).includes('ADMIN'));
  assert.ok(core.roleOptions(community, me, member('ADMIN', 'other', '8')).includes('BLOCKED'));
  assert.deepEqual(core.roleOptions(community, me, member('MEMBER', me.uuid, me.id)), []);
});

test('role changes protect self, owner and peers, allow bans and restoring membership', () => {
  const community = { uuid: 'c', ownerId: '1', members: [member('ADMIN', me.uuid, me.id)] };
  for (const target of [member('ADMIN', 'peer', '2'), member('MEMBER', 'owner', '1'), member('OWNER', 'old', '3'), ...community.members]) {
    assert.deepEqual(core.roleOptions(community, me, target), []);
  }
  assert.deepEqual(core.roleOptions(community, me, member('MEMBER', 'other', '8')), ['BLOCKED', 'EVERYONE', 'SUBSCRIBER', 'MODERATOR']);
  assert.ok(core.roleOptions(community, me, member('BLOCKED', 'other', '8')).includes('MEMBER'));
  for (const role of ['MODERATOR', 'OWNER', 'MEMBER', 'BLOCKED', 'unknown']) {
    const other = { ...community, members: [member(role, me.uuid, me.id)] };
    assert.equal(core.adminRole(other, me), null);
    assert.deepEqual(core.roleOptions(other, me, member('MEMBER', 'other', '8')), []);
  }
});

test('moderators may edit visible rooms without community or role administration', () => {
  const me = { id: '2' };
  const community = { ownerId: '1', members: [{ userId: '2', role: 'MODERATOR' }] };
  assert.equal(core.canEditRoom(core.communityRole(community, me)), true);
  assert.equal(core.canEditRoom('MODERATOR', { hidden: true }), false);
  assert.equal(core.adminRole(community, me), null);
  assert.deepEqual(core.roleOptions(community, me, { userId: '3', role: 'MEMBER' }), []);
  for (const role of ['OWNER', 'ADMIN']) assert.equal(core.canEditRoom(role, { hidden: true }), true);
  for (const role of ['SUBSCRIBER', 'MEMBER', 'EVERYONE', 'BLOCKED', 'unknown']) {
    assert.equal(core.canEditRoom(role), false);
  }
});

test('room edit is checked against the room itself and permission choices cap at the caller role', () => {
  assert.equal(core.canEditRoom('MODERATOR', { readPermission: 'MODERATOR', writePermission: 'MODERATOR' }), true);
  assert.equal(core.canEditRoom('MODERATOR', { readPermission: 'ADMIN' }), false);
  assert.equal(core.canEditRoom('MODERATOR', { writePermission: 'ADMIN' }), false);
  assert.equal(core.canEditRoom('ADMIN', { readPermission: 'OWNER' }), false);
  assert.equal(core.canEditRoom('OWNER', { readPermission: 'OWNER', hidden: true }), true);
  assert.deepEqual(core.assignableRoomPermissions('MODERATOR'), ['EVERYONE', 'MEMBER', 'SUBSCRIBER', 'MODERATOR']);
  assert.deepEqual(core.assignableRoomPermissions('ADMIN'), ['EVERYONE', 'MEMBER', 'SUBSCRIBER', 'MODERATOR', 'ADMIN']);
  assert.ok(core.assignableRoomPermissions('OWNER').includes('OWNER'));
  assert.deepEqual(core.assignableRoomPermissions('BLOCKED'), []);
});
