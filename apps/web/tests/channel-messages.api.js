// Run from apps/web with npx jest --runInBand --config tests/jest-api.config.cjs
jest.mock('../src/api2/prisma', () => ({
  user: { findUnique: jest.fn() },
  member: { findUnique: jest.fn() },
  channel: { findUnique: jest.fn() },
  message: { findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() },
}));
jest.mock('../src/lib/nextconnect', () => {
  const create = () => {
    const routes = { use: () => routes };
    for (const method of ['get', 'post', 'patch', 'delete']) {
      routes[method] = (fn) => { routes[method.toUpperCase()] = fn; return routes; };
    }
    return routes;
  };
  return { __esModule: true, default: create, requireAuthMiddleware: () => undefined };
});
jest.mock('../src/lib/ablyServer', () => ({ ablyLite: jest.fn() }));

const db = require('../src/api2/prisma');
const messages = require('../src/pages/api/messages/[id]').default;
const { getChannelAccess } = require('../src/api2/access');

async function request(handler, body = {}) {
  const res = { status: jest.fn().mockReturnThis(), end: jest.fn(), json: jest.fn() };
  await handler({ authId: 'caller', body, query: { id: 'msg' } }, res);
  return res.status.mock.calls[0]?.[0] ?? 200;
}

beforeEach(() => {
  jest.resetAllMocks();
  db.user.findUnique.mockResolvedValue({ id: 1n });
  db.member.findUnique.mockResolvedValue({ role: 'MEMBER' });
  db.channel.findUnique.mockResolvedValue({
    id: 2n, uuid: 'room', communityId: 3n, type: 'CHAT', community: { ownerId: 9n },
    readPermission: 'MEMBER', writePermission: 'MEMBER',
  });
});

test.each(['PATCH', 'DELETE'])('%s rejects messages that back a community post', async (method) => {
  db.message.findUnique.mockResolvedValue({ authorId: 1n, channelId: 2n, post: { id: 4n } });
  expect(await request(messages[method], { text: 'edited' })).toBe(409);
  expect(db.message.update).not.toHaveBeenCalled();
  expect(db.message.delete).not.toHaveBeenCalled();
});

test.each(['PATCH', 'DELETE'])('%s still works for own chat messages', async (method) => {
  db.message.findUnique.mockResolvedValue({ authorId: 1n, channelId: 2n, post: null });
  expect(await request(messages[method], { text: 'edited' })).toBe(200);
});

test('the community owner (Community.ownerId) can read and write without a member row', async () => {
  db.member.findUnique.mockResolvedValue(null);
  db.channel.findUnique.mockResolvedValue({
    id: 2n, uuid: 'room', communityId: 3n, type: 'CHAT', community: { ownerId: 1n },
    readPermission: 'ADMIN', writePermission: 'OWNER',
  });
  expect(await getChannelAccess({ id: 2n }, 1n)).toMatchObject({ role: 'OWNER', isMember: true, canRead: true, canWrite: true });
});
