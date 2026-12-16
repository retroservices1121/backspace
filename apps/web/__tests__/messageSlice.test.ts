import { configureStore } from '@reduxjs/toolkit';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createElement, ReactNode } from 'react';
import { Provider } from 'react-redux';

import { useChat } from '../src/hooks/useConversations';
import messageReducer, { messageActions } from '../src/store/messageSlice';

// messageSlice/useConversations import via the app's path aliases, which jest does not map; stub them by specifier.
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
jest.mock('lib/ably', () => ({ buildSubscriptionChannel: (id: bigint) => `conversation[${id}]` }), { virtual: true });
jest.mock('store/messageSlice', () => jest.requireActual('../src/store/messageSlice'), { virtual: true });
jest.mock('store/appSlice', () => ({ toggleDrawer: jest.fn() }), { virtual: true });
jest.mock('store/user/selectors', () => ({ selectUserConversations: () => [] }), { virtual: true });
jest.mock('store/usersSlice', () => ({ usersActions: { upsertUsers: jest.fn() } }), { virtual: true });
jest.mock('store/store', () => ({
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  useAppDispatch: () => require('react-redux').useDispatch(),
}), { virtual: true });
jest.mock('store/message/selectors', () => {
  type State = { message: { conversations: Record<string, unknown>; activeConversation?: bigint } };
  const selectActive = (state: State) => {
    const id = state.message.activeConversation;
    return id != null ? state.message.conversations[id.toString()] : undefined;
  };
  return { selectActive, selectConversations: (state: State) => state.message.conversations };
}, { virtual: true });
// Realtime: record subscriptions instead of connecting to Ably.
const subscribe = jest.fn();
const unsubscribe = jest.fn();
jest.mock('../src/hooks/usePubSub', () => ({ usePubSub: () => ({ subscribe, unsubscribe }) }));

type Row = { id: bigint; createdAt: Date; text: string };
const row = (id: number): Row => ({ id: BigInt(id), createdAt: new Date(id * 1000), text: `m${id}` });
const page = (messages: Row[]) => ({ status: 200, data: { messages, members: [] } });

/** Opens a conversation the way the UI does: the switch renders (and useChat's effect runs) before its page loads. */
async function open(store: ReturnType<typeof makeStore>, id: bigint) {
  let pending: Promise<unknown> = Promise.resolve();
  act(() => { pending = store.dispatch(messageActions.changeConversation(id)); });
  await act(async () => { await pending; });
}

function makeStore() {
  return configureStore({
    reducer: { message: messageReducer },
    middleware: (getDefault) => getDefault({ serializableCheck: false, immutableCheck: false }),
  });
}

/** Mounts the conversation screen's hook (it owns the realtime subscription and the catch-up refresh). */
function mountChat(store: ReturnType<typeof makeStore>) {
  const wrapper = ({ children }: { children: ReactNode }) => createElement(Provider, { store }, children);
  return renderHook(() => useChat(), { wrapper });
}

beforeEach(() => {
  getMessages.mockReset();
  subscribe.mockReset();
  unsubscribe.mockReset();
});

test('reopening a previously loaded conversation fetches messages that arrived while away', async () => {
  const store = makeStore();
  const a = { id: BigInt(1), members: [] };
  const b = { id: BigInt(2), members: [] };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  store.dispatch(messageActions.upsertConversations([a, b] as any));
  mountChat(store);

  // Open A: initial newest page (first open: no refresh from useChat, the thread was never synced).
  getMessages.mockResolvedValueOnce(page([row(11), row(10)]));
  await open(store, a.id);
  expect(getMessages).toHaveBeenCalledTimes(1);
  expect(subscribe).toHaveBeenLastCalledWith('conversation[1]', expect.any(Function));

  // Switch to B: A is unsubscribed.
  getMessages.mockResolvedValueOnce(page([row(20)]));
  await open(store, b.id);
  expect(unsubscribe).toHaveBeenCalledWith('conversation[1]');
  expect(getMessages).toHaveBeenCalledTimes(2);

  // A DM lands in A while B is open (no event reaches us); reopen A. useChat resubscribes and catches up.
  getMessages.mockResolvedValueOnce(page([row(12), row(11), row(10)]));
  await open(store, a.id);
  await waitFor(() => expect(getMessages).toHaveBeenCalledTimes(3));

  // The catch-up requests the newest page (no cursor), not the page older than A's lastId.
  expect(getMessages.mock.calls[2]).toEqual([a.id, undefined]);
  await waitFor(() => {
    const thread = store.getState().message.conversations['1'];
    expect(thread.messages.map((m) => m.id)).toContain(BigInt(12));
    expect(thread.newestSyncedId).toBe(BigInt(12));
  });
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
