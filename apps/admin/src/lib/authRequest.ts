import { authRequestError } from '@backspace/auth/src/request';
import { NextRequest, NextResponse } from 'next/server';

export function rejectInvalidAuthRequest({ headers }: NextRequest) {
  const status = authRequestError({
    contentType: headers.get('content-type'),
    origin: headers.get('origin'),
    referer: headers.get('referer'),
    host: headers.get('host'),
    configuredOrigin: process.env.ADMIN_ORIGIN,
    requiresOrigin: true,
  });
  if (status) return NextResponse.json({ error: status === 415 ? 'Expected JSON.' : 'Untrusted origin.' }, { status });
}
