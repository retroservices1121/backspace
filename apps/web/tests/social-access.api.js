// Run from apps/web with npx jest --runInBand --config tests/jest-api.config.cjs
jest.mock('../src/api2/prisma', () => ({
  user: { findUnique: jest.fn() },
  community: { findUnique: jest.fn(), findMany: jest.fn(), count: jest.fn() },
  member: { findUnique: jest.fn(), findMany: jest.fn(), updateMany: jest.fn() },
  channel: { findUnique: jest.fn(), findMany: jest.fn() },
  post: {
    count: jest.fn(), findUnique: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn(),
  },
  repost: { create: jest.fn(), deleteMany: jest.fn(), count: jest.fn(), findUnique: jest.fn() },
  bookmark: { create: jest.fn(), deleteMany: jest.fn(), count: jest.fn(), findUnique: jest.fn() },
}));

// Exercise the registered handlers with a verified identity and no live database.
jest.mock('../src/lib/nextconnect', () => () => {
  const routes = { use: () => routes };
  for (const method of ['get', 'put', 'post', 'delete']) {
    routes[method] = fn => {
      routes[method.toUpperCase()] = fn;
      return routes;
    };
  }
  return routes;
});
jest.mock('../src/store/feedSlice', () => ({ FilterOptions: { FOLLOWING: 'following' } }));
jest.mock('../src/lib/markets/gatePostReference', () => ({ ensureGatePostReference: jest.fn() }));
jest.mock('../src/lib/mention', () => ({}));
jest.mock('../src/lib/tokenMention', () => ({}));

const db = require('../src/api2/prisma');
const member = require('../src/pages/api/member/[id]').default;
const like = require('../src/pages/api/like').default;
const post = require('../src/pages/api/post').default;
const feed = require('../src/pages/api/posts/feed').default;
const { getChannelAccess, getReadableChannelUuidsForUser } = require('../src/api2/access');

async function request(handler, body = {}, query = { id: '3' }) {
  const res = {
    status: jest.fn().mockReturnThis(), end: jest.fn(), json: jest.fn(),
    setHeader: jest.fn(), send: jest.fn(),
  };
  await handler({ authId: 'caller', body, query }, res);
  return res.status.mock.calls[0]?.[0] ?? 200;
}

beforeEach(() => {
  jest.resetAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 1n, following: [{ accountId: 7n }] });
  db.community.findMany.mockResolvedValue([]);
  db.member.findMany.mockResolvedValue([]);
  db.channel.findUnique.mockResolvedValue({
    id: 2n, communityId: 3n, community: { ownerId: 9n },
    readPermission: 'MEMBER', writePermission: 'ADMIN',
  });
});

test('closed communities reject joins and bans survive leave and rejoin', async () => {
  db.community.findUnique.mockResolvedValue({ allowJoin: false });
  expect(await request(member.POST)).toBe(403);
  db.member.findUnique.mockResolvedValue({ role: 'BLOCKED' });
  expect(await request(member.DELETE)).toBe(403);
  expect(await request(member.POST)).toBe(403);
});

test('nonmembers and members cannot grant roles, admins cannot grant ownership or admin', async () => {
  for (const members of [[], [{ role: 'MEMBER' }], [{ role: 'ADMIN' }]]) {
    db.community.findUnique.mockResolvedValue({ ownerId: 9n, members });
    expect(await request(member.PUT, { userId: '1', role: 'OWNER' })).toBe(403);
    expect(await request(member.PUT, { userId: '2', role: 'ADMIN' })).toBe(403);
  }
  expect(db.member.updateMany).not.toHaveBeenCalled();
  db.community.findUnique.mockResolvedValue({ ownerId: 1n, members: [] });
  db.member.updateMany.mockResolvedValue({ count: 1 });
  expect(await request(member.PUT, { userId: '2', role: 'ADMIN' })).toBe(200);
});

test.each([
  [null, false, false], ['BLOCKED', false, false], ['OWNER', false, false],
  ['MEMBER', true, false], ['ADMIN', true, true],
])('channel access and subscriptions for non-owner role %s', async (role, canRead, canWrite) => {
  db.member.findUnique.mockResolvedValue(role && { role });
  db.member.findMany.mockResolvedValue(role ? [{ communityId: 3n, role }] : []);
  db.channel.findMany.mockResolvedValue([{ communityId: 3n, uuid: 'chat', readPermission: 'MEMBER' }]);
  expect(await getChannelAccess({ id: 2n }, 1n)).toMatchObject({ canRead, canWrite });
  expect(await getReadableChannelUuidsForUser(1n)).toEqual(canRead ? ['chat'] : []);
  if (!canWrite) {
    db.post.findUnique.mockResolvedValue({ authorId: 1n, message: { channelId: 2n } });
    db.post.findFirst.mockResolvedValue({ authorId: 1n, message: { channelId: 2n } });
    expect(await request(post.PUT, { id: '4' })).toBe(403);
  }
});

test('invisible posts cannot expose their author through likes', async () => {
  db.post.count.mockResolvedValue(0);
  expect(await request(like.PUT, { postId: '4', like: true })).toBe(404);
  expect(db.post.findUnique).not.toHaveBeenCalled();
  expect(db.post.findFirst).not.toHaveBeenCalled();
});

test('following paginates by post id while filtering by author', async () => {
  db.post.findMany.mockResolvedValue([]);
  await request(feed.GET, {}, { filter: 'following', before: '12', limit: '5' });
  expect(db.post.findMany.mock.calls[0][0]).toMatchObject({
    cursor: { id: 12n }, skip: 1, take: 5,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    where: { AND: expect.arrayContaining([{ authorId: { in: [7n] } }]) },
  });
});

test('channel detail rejects out-of-range ids before querying Prisma', async () => {
  const channel = require('../src/pages/api/channels/[id]').default;
  const { parseBigIntId } = require('../src/api2/access');
  expect(parseBigIntId('9223372036854775807')).toBe(9223372036854775807n);
  expect(await request(channel.GET, {}, { id: '9223372036854775808' })).toBe(400);
  expect(db.channel.findUnique).not.toHaveBeenCalled();
});

test('channel detail checks read permission before loading messages with public authors', async () => {
  const channel = require('../src/pages/api/channels/[id]').default;
  const { publicUserSelect } = require('../src/api2/publicSelects');
  db.member.findUnique.mockResolvedValue(null);
  expect(await request(channel.GET)).toBe(403);
  db.member.findUnique.mockResolvedValue({ role: 'MEMBER' });
  db.channel.findUnique.mockResolvedValueOnce({
    id: 3n, communityId: 3n, community: { ownerId: 9n }, readPermission: 'ADMIN',
  });
  expect(await request(channel.GET)).toBe(403);
  expect(db.channel.findUnique).toHaveBeenCalledTimes(2);
  expect(await request(channel.GET)).toBe(200);
  expect(db.channel.findUnique.mock.calls[3][0].include.messages.include.author)
    .toEqual({ select: publicUserSelect });
});

test('my communities include owned ones and hide directories from banned members', async () => {
  const communities = require('../src/pages/api/communities').default;
  const json = jest.fn();
  const res = { status: jest.fn().mockReturnThis(), json };
  const row = (id, ownerId, members) => ({
    id, ownerId, channelOrder: ['c'], channels: [{ uuid: 'c' }], members, _count: { members: members.length },
  });
  db.community.findMany.mockResolvedValue([
    row(3n, 1n, []),
    row(4n, 9n, [{ userId: 1n, role: 'BLOCKED' }, { userId: 5n, role: 'MEMBER' }]),
    row(5n, 9n, [{ userId: 1n, role: 'MEMBER' }, { userId: 5n, role: 'MEMBER' }]),
    // Legacy OWNER row for a non-owner: not a member, must not leak anything.
    row(6n, 9n, [{ userId: 1n, role: 'OWNER' }, { userId: 5n, role: 'MEMBER' }]),
  ]);
  await communities.GET({ authId: 'caller', query: {} }, res);
  expect(db.community.findMany.mock.calls[0][0].where).toEqual({
    archivedAt: null,
    OR: [{ ownerId: 1n }, { members: { some: { userId: 1n, role: { not: 'OWNER' } } } }],
  });
  expect(json.mock.calls[0][0]).toHaveLength(3);
  const [owned, banned, joined] = json.mock.calls[0][0];
  expect(owned).toMatchObject({ id: 3n, memberCount: 0, channels: [{ uuid: 'c' }] });
  expect(banned).toMatchObject({ memberCount: 2, channels: [], channelOrder: [], members: [{ userId: 1n, role: 'BLOCKED' }] });
  expect(banned.members).toHaveLength(1);
  expect(joined.members).toHaveLength(2);
  expect(joined).not.toHaveProperty('_count');
});

test.each(['repost', 'bookmark'])('%s requires a visible post and never leaks counts', async (route) => {
  const handler = require(`../src/pages/api/post/[id]/${route}`).default;
  db.post.findFirst.mockResolvedValue(null);
  expect(await request(handler.POST, {}, { id: '4' })).toBe(404);
  expect(db[route].create).not.toHaveBeenCalled();
  // Removing your own row still works, but counts stay hidden.
  expect(await request(handler.DELETE, {}, { id: '4' })).toBe(404);
  expect(db[route].deleteMany).toHaveBeenCalledWith({ where: { postId: 4n, userId: 1n } });
  expect(db[route].count).not.toHaveBeenCalled();
  expect(await request(handler.POST, {}, { id: 'nope' })).toBe(400);
  db.post.findFirst.mockResolvedValue({ id: 4n });
  db[route].count.mockResolvedValue(1);
  expect(await request(handler.POST, {}, { id: '4' })).toBe(200);
  expect(db[route].create).toHaveBeenCalledWith({ data: { postId: 4n, userId: 1n } });
});

test('views only count on visible posts and skip the author', async () => {
  const view = require('../src/pages/api/post/[id]/view').default;
  db.post.findFirst.mockResolvedValue(null);
  expect(await request(view.POST, {}, { id: '4' })).toBe(404);
  db.post.findFirst.mockResolvedValue({ authorId: 1n, viewCount: 5 });
  expect(await request(view.POST, {}, { id: '4' })).toBe(200);
  expect(db.post.update).not.toHaveBeenCalled();
  db.post.findFirst.mockResolvedValue({ authorId: 2n, viewCount: 5 });
  db.post.update.mockResolvedValue({ viewCount: 6 });
  expect(await request(view.POST, {}, { id: '4' })).toBe(200);
  expect(db.post.update).toHaveBeenCalledTimes(1);
});
