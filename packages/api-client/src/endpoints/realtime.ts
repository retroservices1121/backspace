import type { ApiClient } from '../client';
import { type RealtimeTokenRequest, realtimeTokenRequestSchema } from '../schemas/realtime';

/** POST /realtime/token: an Ably TokenRequest for the signed-in user. Never log the result. */
export function getRealtimeToken(client: ApiClient): Promise<RealtimeTokenRequest> {
  return client.request('/realtime/token', { method: 'POST', schema: realtimeTokenRequestSchema });
}
