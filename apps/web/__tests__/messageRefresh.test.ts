import { fetchMessageWindow } from '../src/lib/messageRefresh';

const history = Array.from({ length: 80 }, (_, index) => ({ id: BigInt(100 - index) }));

test('bridges multiple pages across a deleted sync boundary', async () => {
  const rows = history.filter(({ id }) => id !== BigInt(55));
  const load = jest.fn(async (cursor?: bigint) => rows.filter(({ id }) => !cursor || id < cursor).slice(0, 20));
  expect(await fetchMessageWindow(BigInt(55), load)).toEqual(rows.slice(0, 60));
  expect(load.mock.calls).toEqual([[undefined], [BigInt(81)], [BigInt(61)]]);
});

test('an initially empty conversation can receive more than one page', async () => {
  const load = jest.fn().mockResolvedValueOnce(history.slice(0, 20)).mockResolvedValueOnce(history.slice(20, 24));
  expect(await fetchMessageWindow(undefined, load)).toEqual(history.slice(0, 24));
});

test('rejects a partial refresh if a later page fails', async () => {
  const load = jest.fn().mockResolvedValueOnce(history.slice(0, 20)).mockRejectedValueOnce(new Error('offline'));
  await expect(fetchMessageWindow(BigInt(40), load)).rejects.toThrow('offline');
});
