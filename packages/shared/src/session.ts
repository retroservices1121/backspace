import { toByteArray } from 'base64-js';

// Unverified claims are only a replay guard. The API authenticates the bearer.
export function tokenSession(token: string | null) {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length !== 3 || parts.some(part => !/^[\w-]+$/.test(part))) return null;
    const payload = parts[1]!;
    const bytes = toByteArray(payload.padEnd(Math.ceil(payload.length / 4) * 4, '='));
    const { sub, sid } = JSON.parse(String.fromCharCode(...bytes));
    if (typeof sub !== 'string' || !sub || typeof sid !== 'string' || !sid) return null;
    return { sub, sid };
  } catch {
    return null;
  }
}

export type TokenSession = ReturnType<typeof tokenSession>;

export function sameSession(origin: TokenSession, token: string | null): boolean {
  const next = tokenSession(token);
  return !!origin && origin.sub === next?.sub && origin.sid === next.sid;
}
