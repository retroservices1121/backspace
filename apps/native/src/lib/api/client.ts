import { createApiClient, type FetchLike } from '@backspace/api-client';
import { fetch } from 'expo/fetch';
import { refreshAfterUnauthorized } from '@/auth/token-store';

export const API_BASE_URL = process.env.EXPO_PUBLIC_BACKSPACE_API_URL || 'https://backspace.to/api';

type TokenGetter = () => Promise<string | null>;
let getAccessToken: TokenGetter = async () => null;

/**
 * Connects the singleton client to the current session's token getter.
 * Called by <ApiSessionBridge /> (src/lib/api/session-bridge.tsx) whenever the session changes.
 */
export function setAccessTokenGetter(getter: TokenGetter) {
  getAccessToken = getter;
}

/** expo/fetch, retried once with a freshly rotated access token after a 401 on an authenticated call. */
const fetchWithRefresh: FetchLike = async (url, init) => {
  const sent = init.headers.Authorization?.startsWith('Bearer ') ? init.headers.Authorization.slice(7) : null;
  const response = await fetch(url, init);
  if (response.status !== 401 || !sent) return response;
  const fresh = await refreshAfterUnauthorized(sent);
  if (!fresh || fresh === sent) return response;
  return fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${fresh}` } });
};

/** App-wide Backspace API client. Adds the bearer token for authenticated calls; never logs it. */
export const apiClient = createApiClient({
  baseUrl: API_BASE_URL,
  fetch: fetchWithRefresh,
  getToken: () => getAccessToken(),
});
