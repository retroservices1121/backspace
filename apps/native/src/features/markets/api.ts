import type { GateApi } from '@backspace/markets';
import type { HttpMethod } from '@backspace/api-client';
import { Platform } from 'react-native';
import { apiClient } from '@/lib/api/client';

export { ApiError } from '@backspace/api-client';

export type PortfolioPosition = {
  positionId: string; eventId: string; tokenId: string; outcome: string; size: number;
  averagePrice: number; value: number; availableSize: number; lockedSize: number;
  claimableAmount: number; settlementStatus: string; won: boolean;
};
export type PortfolioSummary = {
  total: number; dailyPnl: number; positionValue: number; available: number; unclaimed: number;
  positions: PortfolioPosition[];
};
// orderMode is the execution mode; orderType is time-in-force. A market buy
// is { orderMode: 'MARKET', orderType: 'FOK', totalCost }.
export type OrderMode = 'LIMIT' | 'MARKET';
export type OrderTimeInForce = 'GTC' | 'GTD' | 'FOK' | 'FAK';
export type PlaceOrderInput = {
  tokenId: string; side: 'BUY' | 'SELL'; price?: string; size?: string; totalCost?: string;
  orderType?: OrderTimeInForce; orderMode?: OrderMode; clientOrderId: string;
  product?: 'prediction' | 'event_contracts';
};

/** Gate DexBuilder `x-perp-device-type`: 1 Android, 2 iOS, 3 web. The server forwards it; it is not a secret. */
const GATE_DEVICE_TYPE = Platform.OS === 'ios' ? '2' : Platform.OS === 'android' ? '1' : '3';

/**
 * Authenticated call to the server's `/native/markets/*` routes. Gate keys and signatures stay on the
 * server; the app only sends its Backspace session token (added by the shared API client).
 */
function marketsRequest<T>(path: string, options: { method?: HttpMethod; body?: unknown; idempotencyKey?: string } = {}) {
  return apiClient.request<T>(`/native/markets${path}`, {
    method: options.method,
    body: options.body,
    headers: { 'x-perp-device-type': GATE_DEVICE_TYPE, ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}) },
  });
}

export function getPortfolio() {
  return marketsRequest<PortfolioSummary>('/portfolio');
}

export function placeOrder(input: PlaceOrderInput) {
  // status PROCESSING means Gate accepted the order; it is not a fill.
  return marketsRequest<{ orderId: string; status: string; accepted?: boolean; filled?: boolean }>('/orders', { method: 'POST', body: input });
}

/** Short-lived custom-auth JWT that signs the user in to their Coinbase CDP embedded wallet. */
export async function getCdpToken() {
  return (await marketsRequest<{ token: string }>('/cdp/token')).token;
}

/** `GateApi` transport for the shared `@backspace/markets` funding/withdraw/registration flows. */
export const nativeGateApi: GateApi = <T,>(path: string, body?: unknown, idempotencyKey?: string) =>
  marketsRequest<T>(path, { method: body === undefined ? 'GET' : 'POST', body, idempotencyKey });
