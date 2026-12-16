import { getMarketConversations, searchMarkets } from '@backspace/api-client';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { type GateProduct, getMarketAnyProduct, listMarkets } from '@/lib/gate';
import { marketQueryKeys } from './query-keys';

/** The live Gate catalog (active, open markets), shared by the Markets tab and the feed. */
export function useGateCatalog(product: GateProduct = 'prediction', enabled = true) {
  return useQuery({
    queryKey: marketQueryKeys.catalog(product),
    queryFn: () => listMarkets(undefined, product),
    refetchInterval: 60_000,
    staleTime: 30_000,
    enabled,
  });
}

export function useMarketSearch(query: string) {
  return useQuery({
    queryKey: marketQueryKeys.search(query),
    queryFn: () => searchMarkets(apiClient, query),
    enabled: Boolean(query),
    staleTime: 30_000,
  });
}

/**
 * One market by id when the product is unknown (a post only stores `gateMarketId`): Prediction first,
 * then Event Contracts, like web `GET /api/markets/{id}` without `?product=`.
 */
export function useAnyGateMarket(id: string | null) {
  return useQuery({
    queryKey: [...marketQueryKeys.market(id ?? '', 'prediction'), 'any'],
    queryFn: () => getMarketAnyProduct(id ?? ''),
    enabled: Boolean(id),
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Recent posts about live markets (GET /markets/conversations), or about one market when `marketId` is
 * given (server-side lookup, so attached posts show for Prediction and Event Contracts markets alike).
 */
export function useMarketConversations(marketId?: string, product?: GateProduct, enabled = true) {
  return useQuery({
    queryKey: marketId ? marketQueryKeys.marketConversations(marketId, product) : marketQueryKeys.conversations,
    queryFn: () => getMarketConversations(apiClient, marketId ? { marketId, product } : undefined),
    staleTime: 15_000,
    refetchInterval: 30_000,
    enabled,
  });
}
