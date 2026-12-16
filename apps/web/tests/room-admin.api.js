// Run from apps/web with npx jest --runInBand --config tests/jest-api.config.cjs
jest.mock('../src/api2/prisma', () => ({
  user: { findUnique: jest.fn() },
  community: { findFirst: jest.fn() },
  channel: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
}));
jest.mock('../src/lib/nextconnect', () => {
  const create = () => {
    const routes = { use: () => routes };
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      routes[method] = (fn) => { routes[method.toUpperCase()] = fn; return routes; };
    }
    return routes;
  };
  return { __esModule: true, default: create, requireAuthMiddleware: () => undefined };
});

const db = require('../src/api2/prisma');
const createRoom = require('../src/pages/api/channel/index').default;
const editRoom = require('../src/pages/api/channel/[id]').default;

const room = { name: 'General', description: 'd', type: 'CHAT', readPermission: 'EVERYONE', writePermission: 'MEMBER' };

async function request(handler, body, query = {}) {
  const res = { status: jest.fn().mockReturnThis(), end: jest.fn(), json: jest.fn(), send: jest.fn(), setHeader: jest.fn() };
  await handler({ authId: 'caller', body, query }, res);
  return res.status.mock.calls[0]?.[0] ?? 200;
}
const role = (r, ownerId = 9n) => db.community.findFirst.mockResolvedValue({ ownerId, members: r ? [{ role: r }] : [] });

beforeEach(() => {
  jest.resetAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 1n });
  db.channel.create.mockResolvedValue({ id: 5n, name: 'General' });
  db.channel.update.mockResolvedValue({ id: 5n, name: 'General' });
});

test('create: owner and admin allowed; moderator, member and banned rejected', async () => {
  role(null, 1n); expect(await request(createRoom.POST, { communityId: '3', channel: room })).toBe(200);
  role('ADMIN'); expect(await request(createRoom.POST, { communityId: '3', channel: room })).toBe(200);
  for (const r of ['MODERATOR', 'MEMBER', 'BLOCKED', null]) {
    role(r); expect(await request(createRoom.POST, { communityId: '3', channel: room })).toBe(403);
  }
  expect(db.channel.create).toHaveBeenCalledTimes(2);
  expect(db.channel.create.mock.calls[0][0].data).toEqual({ ...room, community: { connect: { id: 3n } } });
});

test('create: ignores client-supplied community/ids and rejects bad input', async () => {
  role(null, 1n);
  await request(createRoom.POST, { communityId: '3', channel: { ...room, id: 99, community: { connect: { id: 7 } } } });
  expect(db.channel.create.mock.calls[0][0].data.community).toEqual({ connect: { id: 3n } });
  expect(db.channel.create.mock.calls[0][0].data.id).toBeUndefined();
  expect(await request(createRoom.POST, { communityId: 'x', channel: room })).toBe(400);
  expect(await request(createRoom.POST, { communityId: '3', channel: { ...room, readPermission: 'OWNER' } })).toBe(400);
  expect(await request(createRoom.POST, { communityId: '3', channel: { ...room, type: 'NOPE' } })).toBe(400);
});

test('edit: role checked against the room\'s own community; room never moved', async () => {
  db.channel.findUnique.mockResolvedValue({ communityId: 4n });
  role('MODERATOR');
  expect(await request(editRoom.PUT, { communityId: '3', channel: { ...room, community: { connect: { id: 3 } } } }, { id: '5' })).toBe(200);
  expect(db.community.findFirst.mock.calls[0][0].where.id).toBe(4n);
  expect(db.channel.update.mock.calls[0][0]).toEqual({ where: { id: 5n }, data: room });
  for (const r of ['MEMBER', 'SUBSCRIBER', 'BLOCKED', null]) {
    role(r); expect(await request(editRoom.PUT, { channel: room }, { id: '5' })).toBe(403);
  }
  db.channel.findUnique.mockResolvedValue(null);
  expect(await request(editRoom.PUT, { channel: room }, { id: '6' })).toBe(404);
});
