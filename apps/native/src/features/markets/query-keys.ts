import type { GateProduct } from '@/lib/gate';

/** TanStack Query keys for Gate/markets data. Kept inside the markets feature so no market key leaks into social code. */
export const marketQueryKeys = {
  portfolio: (userId: string | undefined) => ['gate-portfolio', userId] as const,
  /** The live Gate catalog for one product (read straight from Gate's public API). */
  catalog: (product: GateProduct) => ['gate-markets', product] as const,
  search: (query: string) => ['gate-market-search', query] as const,
  market: (id: string, product: GateProduct) => ['gate-market', id, product] as const,
  /** GET /markets/conversations (Backspace server). */
  conversations: ['market-conversations'] as const,
  /** GET /markets/conversations?marketId= for one market. */
  marketConversations: (id: string, product: GateProduct | undefined) => ['market-conversations', id, product ?? 'any'] as const,
};
