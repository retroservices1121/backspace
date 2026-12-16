// Run from apps/web with npx jest --runInBand --config tests/jest-api.config.cjs
jest.mock('../src/api2/prisma', () => ({
  user: { findUnique: jest.fn() },
  conversation: { count: jest.fn() },
}));
jest.mock('../src/api2/conversation', () => ({ joinConversation: jest.fn() }));
jest.mock('../src/lib/nextconnect', () => {
  const create = () => {
    const routes = { use: () => routes };
    for (const method of ['get', 'put', 'post', 'patch', 'delete']) {
      routes[method] = fn => {
        routes[method.toUpperCase()] = fn;
        return routes;
      };
    }
    return routes;
  };
  return { __esModule: true, default: create, requireAuthMiddleware: jest.fn() };
});

const db = require('../src/api2/prisma');
const { joinConversation } = require('../src/api2/conversation');
const member = require('../src/pages/api/conversation/[id]/member').default;

const response = () => ({ status: jest.fn().mockReturnThis(), end: jest.fn(), json: jest.fn(), setHeader: jest.fn(), send: jest.fn() });

beforeEach(() => {
  jest.clearAllMocks();
  db.conversation.count.mockResolvedValue(1);
});

test('a picked account is connected by id when it still has the username', async () => {
  db.user.findUnique.mockImplementation(({ where }) => Promise.resolve(where.authId ? { id: 7n } : { username: 'ada' }));
  joinConversation.mockResolvedValue({ id: 3n });
  const res = response();

  await member.PUT({ authId: 'caller', body: { username: 'ada', userId: '9' }, query: { id: '3' } }, res);

  expect(joinConversation).toHaveBeenCalledWith(3n, { id: 9n });
  expect(res.status).toHaveBeenCalledWith(200);
});

test('a reassigned username is rejected instead of adding a different account', async () => {
  db.user.findUnique.mockImplementation(({ where }) => Promise.resolve(where.authId ? { id: 7n } : { username: 'ada-renamed' }));
  const res = response();

  await member.PUT({ authId: 'caller', body: { username: 'ada', userId: '9' }, query: { id: '3' } }, res);

  expect(joinConversation).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(409);
});

test('non-members cannot add people', async () => {
  db.user.findUnique.mockResolvedValue({ id: 7n });
  db.conversation.count.mockResolvedValue(0);
  const res = response();

  await member.PUT({ authId: 'caller', body: { username: 'ada', userId: '9' }, query: { id: '3' } }, res);

  expect(joinConversation).not.toHaveBeenCalled();
  expect(res.status).toHaveBeenCalledWith(404);
});

test('a malformed userId is rejected', async () => {
  const res = response();
  await member.PUT({ authId: 'caller', body: { username: 'ada', userId: 'x' }, query: { id: '3' } }, res);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(joinConversation).not.toHaveBeenCalled();
});
