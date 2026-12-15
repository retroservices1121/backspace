type AuthRequest = {
  contentType?: string | null;
  origin?: string | null;
  referer?: string | null;
  host?: string | null;
  configuredOrigin?: string;
  requiresOrigin: boolean;
};

/** Check before consuming credentials or changing session cookies. */
export function authRequestError(request: AuthRequest): 403 | 415 | null {
  const { contentType, origin, referer, host, configuredOrigin, requiresOrigin } = request;
  if (contentType?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') return 415;

  // Native clients and the admin proxy use body tokens without browser headers.
  const sourceHeader = origin ?? referer;
  if (sourceHeader == null) return requiresOrigin ? 403 : null;
  try {
    const source = new URL(sourceHeader);
    if (source.protocol !== 'https:' && source.protocol !== 'http:') return 403;
    // Origin must be a single serialized origin. Only Referer may include a path.
    if (origin != null && origin !== source.origin) return 403;
    if (source.username || source.password) return 403;
    if (host && source.host === host.toLowerCase() &&
        (source.protocol === 'https:' || process.env.NODE_ENV !== 'production')) return null;
    if (configuredOrigin && source.origin === new URL(configuredOrigin).origin) return null;
  } catch {
    return 403;
  }
  return 403;
}
