// Keeps the admin access-token cookie fresh: when it is missing or within a
// minute of expiry and a refresh cookie exists, rotate via the web API's
// /api/auth/refresh before the request reaches a page or route handler.

import { NextRequest, NextResponse } from 'next/server';
import { ACCESS_COOKIE, clearSessionCookies, REFRESH_COOKIE, secondsUntilExpiry, setSessionCookies, upstream, type UpstreamLogin } from '@/lib/session';

export async function middleware(req: NextRequest) {
  const refreshToken = req.cookies.get(REFRESH_COOKIE)?.value;
  if (!refreshToken || secondsUntilExpiry(req.cookies.get(ACCESS_COOKIE)?.value) > 60) return NextResponse.next();

  try {
    const { status, data } = await upstream('refresh', { refreshToken });
    if (status === 200 && typeof data.accessToken === 'string') {
      const login = data as unknown as UpstreamLogin;
      // Make the new token visible to this request's server components.
      req.cookies.set(ACCESS_COOKIE, login.accessToken);
      const response = NextResponse.next({ request: { headers: req.headers } });
      setSessionCookies(response.cookies, login);
      return response;
    }
    if (status === 401) {
      const response = NextResponse.next();
      clearSessionCookies(response.cookies);
      return response;
    }
  } catch {
    // Upstream unreachable: let the page decide (it will redirect to /login).
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|login|api/auth/).*)'],
};
