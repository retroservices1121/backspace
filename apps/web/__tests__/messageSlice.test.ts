import { configureStore } from '@reduxjs/toolkit';

import messageReducer, { messageActions } from '../src/store/messageSlice';

// messageSlice imports via the app's path aliases, which jest does not map; stub them by specifier.
const getMessages = jest.fn();
jest.mock('lib/apiClient', () => ({
  __esModule: true,
  default: { Conversation: { getMessages: (...args: unknown[]) => getMessages(...args) } },
}), { virtual: true });
jest.mock('@src/lib/axios', () => ({ __esModule: true, default: jest.fn() }), { virtual: true });
jest.mock('../src/store/userSlice', () => ({ fetchUser: jest.fn() }));
jest.mock('lib/messageRefresh', () => jest.requireActual('../src/lib/messageRefresh'), { virtual: true });
jest.mock('lib/pagination', () => jest.requireActual('../src/lib/pagination'), { virtual: true });
jest.mock('utils/sorting', () => jest.requireActual('../src/utils/sorting'), { virtual: true });

type Row = { id: bigint; createdAt: Date; text: string };
const row = (id: number): Row => ({ id: BigInt(id), createdAt: new Date(id * 1000), text: `m${id}` });
const page = (messages: Row[]) => ({ status: 200, data: { messages, members: [] } });

function makeStore() {
  return configureStore({
    reducer: { message: messageReducer },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  });
}

beforeEach(() => getMessages.mockReset());

test('reopening a previously loaded conversation fetches messages that arrived while away', async () => {
  const store = makeStore();
  const a = { id: BigInt(1), members: [] };
  const b = { id: BigInt(2), members: [] };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store.dispatch(messageActions.upsertConversations([a, b] as any));

  // Open A: initial newest page.
  getMessages.mockResolvedValueOnce(page([row(11), row(10)]));
  await store.dispatch(messageActions.changeConversation(a.id));
  // Switch to B.
  getMessages.mockResolvedValueOnce(page([row(20)]));
  await store.dispatch(messageActions.changeConversation(b.id));
  // A DM lands in A while B is open (A is unsubscribed); reopen A.
  getMessages.mockResolvedValueOnce(page([row(12), row(11), row(10)]));
  await store.dispatch(messageActions.changeConversation(a.id));

  // The reopen requests the newest page (no cursor), not the page older than A's lastId.
  expect(getMessages.mock.calls[2]).toEqual([a.id, undefined]);
  const thread = store.getState().message.conversations['1'];
  expect(thread.messages.map((m) => m.id)).toContain(BigInt(12));
  expect(thread.newestSyncedId).toBe(BigInt(12));
});

test('first open of a conversation paginates from the newest page', async () => {
  const store = makeStore();
  const a = { id: BigInt(1), members: [] };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store.dispatch(messageActions.upsertConversations([a] as any));
  getMessages.mockResolvedValueOnce(page([row(5)]));
  await store.dispatch(messageActions.changeConversation(a.id));
  expect(getMessages).toHaveBeenCalledWith(a.id, null);
});
