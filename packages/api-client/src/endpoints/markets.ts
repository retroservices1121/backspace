import type { ApiClient } from '../client';
import { type MarketConversation, marketConversationListSchema } from '../schemas/market';

/**
 * GET /markets/conversations: up to 12 recent public posts about live Gate markets (attached via
 * `gateMarketId` or matched by text on the server), newest first. Gate access stays on the server.
 */
export function getMarketConversations(client: ApiClient): Promise<MarketConversation[]> {
  return client.request('/markets/conversations', { schema: marketConversationListSchema });
}
