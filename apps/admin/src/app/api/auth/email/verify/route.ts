import { rejectInvalidAuthRequest } from '@/lib/authRequest';
import { NextRequest, NextResponse } from 'next/server';
import { setSessionCookies, upstream, type UpstreamLogin } from '@/lib/session';

export async function POST(req: NextRequest) {
  const rejection = rejectInvalidAuthRequest(req);
  if (rejection) return rejection;
  const { email, code } = (await req.json().catch(() => ({}))) as { email?: unknown; code?: unknown };
  const { status, data } = await upstream('email/verify', { email, code }, req.headers);
  if (status !== 200 || typeof data.accessToken !== 'string') {
    return NextResponse.json({ ok: false, error: data.error ?? 'Sign-in failed.' }, { status: status === 200 ? 502 : status });
  }
  const response = NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
  setSessionCookies(response.cookies, data as unknown as UpstreamLogin);
  return response;
}
