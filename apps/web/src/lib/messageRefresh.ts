import { MESSAGES_PER_FETCH } from './pagination';

// Publish the batch only after bridging the gap. A failed page leaves the old boundary intact.
export async function fetchMessageWindow<M extends { id: bigint }>(
  newestSyncedId: bigint | undefined,
  fetchPage: (lastId?: bigint) => Promise<M[]>,
): Promise<M[]> {
  const messages: M[] = [];
  let cursor: bigint | undefined;
  for (;;) {
    const page = await fetchPage(cursor);
    messages.push(...page);
    if (page.length < MESSAGES_PER_FETCH) return messages;
    const oldest = page[page.length - 1].id;
    if (newestSyncedId != null && BigInt(oldest) <= BigInt(newestSyncedId)) return messages;
    if (cursor != null && BigInt(oldest) >= BigInt(cursor)) throw new Error('Message pagination stalled');
    cursor = oldest;
  }
}
