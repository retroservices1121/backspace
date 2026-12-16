/**
 * Scopes cached API data to one signed-in session. Signing out clears the query cache and starts a new
 * cache session; async work started earlier (a reply still posting, a like in flight) captures the session
 * with `cacheSession()` and checks `isCacheSession()` before writing, so a late response from the previous
 * account can never repopulate the cache after sign-out.
 */
let current = 0;

export function cacheSession(): number {
  return current;
}

export function isCacheSession(session: number): boolean {
  return session === current;
}

/** Drops every cached query/mutation and invalidates cache writes from work started before this call. */
export function resetCacheSession(queryClient: { clear: () => void }): void {
  current += 1;
  queryClient.clear();
}
