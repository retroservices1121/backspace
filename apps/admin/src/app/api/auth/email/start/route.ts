import { rejectInvalidAuthRequest } from '@/lib/authRequest';
import { NextRequest, NextResponse } from 'next/server';
import { upstream } from '@/lib/session';

export async function POST(req: NextRequest) {
  const rejection = rejectInvalidAuthRequest(req);
  if (rejection) return rejection;
  const { email } = (await req.json().catch(() => ({}))) as { email?: unknown };
  const { status, data } = await upstream('email/start', { email }, req.headers);
  return NextResponse.json({ ok: status === 200, error: data.error ?? null }, { status, headers: { 'Cache-Control': 'no-store' } });
}
