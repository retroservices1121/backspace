import { accessibleChannel } from '../../src/api2/channelAccess';
import prisma from '../../src/api2/prisma';

jest.mock('../../src/api2/prisma', () => ({
  __esModule: true,
  default: { channel: { findUnique: jest.fn() } },
}));

const findChannel = prisma.channel.findUnique as jest.Mock;

test.each([
  [null, false, false],
  ['BLOCKED', false, false],
  ['MEMBER', false, false],
  ['SUBSCRIBER', true, false],
  ['ADMIN', true, true],
] as const)('checks read and write access for role %s', async (role, read, write) => {
  const channel = {
    type: 'CHAT', readPermission: 'SUBSCRIBER', writePermission: 'ADMIN',
    community: { members: role ? [{ role }] : [] },
  };
  findChannel.mockResolvedValue(channel);
  const where = { uuid: 'room' };
  expect(await accessibleChannel('caller', where)).toBe(read ? channel : null);
  expect(await accessibleChannel('caller', where, true)).toBe(write ? channel : null);
  expect(findChannel.mock.calls.at(-1)[0].select.community.select.members.where)
    .toEqual({ user: { authId: 'caller' } });
});
