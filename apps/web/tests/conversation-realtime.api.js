// Run from apps/web with npx jest --runInBand --config tests/jest-api.config.cjs
jest.mock('../src/api2/prisma', () => ({
  user: { findUnique: jest.fn() },
  conversation: { count: jest.fn() },
  directMessage: { create: jest.fn() },
}));
jest.mock('../src/lib/ablyServer', () => {
  const publish = jest.fn();
  return { ablyLite: () => ({ publish }), publish };
});
jest.mock('../src/lib/nextconnect', () => {
  const create = () => {
    const routes = { use: () => routes };
    for (const method of ['get', 'post', 'patch', 'delete']) {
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
const { publish } = require('../src/lib/ablyServer');
const conversation = require('../src/pages/api/conversation/[id]/index').default;

test('a sent DM is announced on Ably without its contents', async () => {
  db.user.findUnique.mockResolvedValue({ id: 7n });
  db.conversation.count.mockResolvedValue(1);
  db.directMessage.create.mockResolvedValue({ id: 42n, text: 'secret', authorId: 7n, conversationId: 3n });
  const res = { status: jest.fn().mockReturnThis(), end: jest.fn(), setHeader: jest.fn(), send: jest.fn() };

  await conversation.POST({ authId: 'caller', body: { text: 'secret' }, query: { id: '3' } }, res);

  expect(publish).toHaveBeenCalledTimes(1);
  const [topic, payload] = publish.mock.calls[0];
  expect(topic).toBe('conversation[3]');
  expect(payload).toEqual({ id: 42n, conversationId: 3n });
  expect(JSON.stringify(payload, (_key, value) => (typeof value === 'bigint' ? value.toString() : value))).not.toContain('secret');
});
