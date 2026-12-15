import { rejectInvalidAuthRequest } from '@/lib/authRequest';
import { NextRequest, NextResponse } from 'next/server';
import { ACCESS_COOKIE, clearSessionCookies, REFRESH_COOKIE, upstream } from '@/lib/session';

export async function POST(req: NextRequest) {
  const rejection = rejectInvalidAuthRequest(req);
  if (rejection) return rejection;
  const refreshToken = req.cookies.get(REFRESH_COOKIE)?.value;
  const accessToken = req.cookies.get(ACCESS_COOKIE)?.value;
  if (refreshToken || accessToken) {
    const result = await upstream('logout', { refreshToken }, req.headers, accessToken).catch(() => null);
    if (!result || result.status < 200 || result.status >= 300 || result.data?.ok !== true) {
      return NextResponse.json({ error: 'Could not confirm sign out.' }, { status: 502 });
    }
  }
  const response = NextResponse.json({ ok: true });
  clearSessionCookies(response.cookies);
  return response;
}
