import type { ApiClient } from '../client';
import { type MarketConversation, marketConversationListSchema, marketSearchListSchema } from '../schemas/market';

export interface MarketConversationsFilter {
  /** Only posts about this Gate market (attached via `gateMarketId` or matched by text). */
  marketId: string;
  /** Gate product of the market; the server tries both when omitted. */
  product?: 'prediction' | 'event_contracts';
}

/**
 * GET /markets/conversations: up to 12 recent public posts about live Gate markets (attached via
 * `gateMarketId` or matched by text on the server), newest first. With `filter`, posts about that one
 * market (Prediction or Event Contracts). Gate access stays on the server.
 */
export function getMarketConversations(client: ApiClient, filter?: MarketConversationsFilter): Promise<MarketConversation[]> {
  const query = filter
    ? `?marketId=${encodeURIComponent(filter.marketId)}${filter.product ? `&product=${encodeURIComponent(filter.product)}` : ''}`
    : '';
  return client.request(`/markets/conversations${query}`, { schema: marketConversationListSchema });
}

/** Gate filters while paging, before the server limits the composer suggestions. */
export function searchMarkets(client: ApiClient, query: string) {
  return client.request(`/markets?q=${encodeURIComponent(query)}&limit=8`, { schema: marketSearchListSchema });
}
