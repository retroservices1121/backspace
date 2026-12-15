// Rotating refresh tokens.
//
// Each refresh token is one AuthSession row; only its SHA-256 hash is
// stored. A login starts a family (familyId = first row's id, which is also
// the `sid` claim of every access token issued for that login). Refreshing
// rotates: the presented row is retired (revokedAt + replacedById) and a new
// row joins the family with a fresh 30-day sliding expiry.
//
// Reuse detection: presenting a token that was already rotated revokes the
// whole family except for retries of the immediate predecessor within 30s.

import { createHash, createHmac, randomBytes, randomUUID } from 'crypto';

export const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export type SessionRecord = {
  id: string;
  familyId: string;
  principalId: string;
  refreshTokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
};

export type SessionMeta = { userAgent?: string | null; ip?: string | null };

export interface SessionStore {
  createSession(data: {
    id: string;
    familyId: string;
    principalId: string;
    refreshTokenHash: string;
    expiresAt: Date;
    userAgent: string | null;
    ip: string | null;
    now: Date;
  }): Promise<SessionRecord>;
  findSessionByHash(refreshTokenHash: string): Promise<SessionRecord | null>;
  /**
   * Atomically retires the row iff it is still live (revokedAt null).
   * Returns false when another request already retired it.
   */
  markRotated(id: string, replacedById: string, now: Date): Promise<boolean>;
  /** Sets revokedAt on every still-live row in the family. */
  revokeFamily(familyId: string, now: Date): Promise<void>;
}

export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export type IssuedSession = { session: SessionRecord; refreshToken: string };

export async function startSession(
  store: SessionStore,
  principalId: string,
  meta: SessionMeta = {},
  now: Date = new Date(),
): Promise<IssuedSession> {
  const id = randomUUID();
  const refreshToken = generateRefreshToken();
  const session = await store.createSession({
    id,
    familyId: id,
    principalId,
    refreshTokenHash: hashRefreshToken(refreshToken),
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
    now,
  });
  return { session, refreshToken };
}

export type RotateResult =
  | ({ ok: true } & IssuedSession)
  | { ok: false; reason: 'invalid' | 'expired' | 'revoked' | 'reused' };

// A random successor id plus the presented secret lets retries reconstruct
// the same token without storing a recoverable secret in the database.
function successorToken(token: string, id: string) {
  return createHmac('sha256', token).update(id).digest('base64url');
}

async function issueInFamily(store: SessionStore, previous: SessionRecord, id: string, refreshToken: string, meta: SessionMeta, now: Date): Promise<IssuedSession> {
  const session = await store.createSession({
    id,
    familyId: previous.familyId,
    principalId: previous.principalId,
    refreshTokenHash: hashRefreshToken(refreshToken),
    expiresAt: new Date(now.getTime() + REFRESH_TOKEN_TTL_MS),
    userAgent: meta.userAgent ?? null,
    ip: meta.ip ?? null,
    now,
  });
  return { session, refreshToken };
}

export async function rotateSession(
  store: SessionStore,
  presentedToken: string,
  meta: SessionMeta = {},
  now: Date = new Date(),
): Promise<RotateResult> {
  if (typeof presentedToken !== 'string' || presentedToken.length < 20 || presentedToken.length > 200) {
    return { ok: false, reason: 'invalid' };
  }
  const current = await store.findSessionByHash(hashRefreshToken(presentedToken));
  if (!current) return { ok: false, reason: 'invalid' };

  const handleRetired = async (row: SessionRecord): Promise<RotateResult> => {
    if (!row.replacedById) return { ok: false, reason: 'revoked' }; // logged out / family revoked
    if (row.revokedAt && now.getTime() - row.revokedAt.getTime() < 30_000) {
      const refreshToken = successorToken(presentedToken, row.replacedById);
      const session = await store.findSessionByHash(hashRefreshToken(refreshToken));
      if (session && session.id === row.replacedById && !session.revokedAt && session.expiresAt > now) {
        return { ok: true, session, refreshToken };
      }
    }
    await store.revokeFamily(row.familyId, now);
    return { ok: false, reason: 'reused' };
  };

  if (current.revokedAt) return handleRetired(current);
  if (current.expiresAt.getTime() <= now.getTime()) return { ok: false, reason: 'expired' };

  const nextId = randomUUID();
  const won = await store.markRotated(current.id, nextId, now);
  if (!won) {
    // Lost a race with a concurrent refresh of the same token.
    const latest = await store.findSessionByHash(current.refreshTokenHash);
    return handleRetired(latest ?? { ...current, revokedAt: now, replacedById: nextId });
  }
  return { ok: true, ...(await issueInFamily(store, current, nextId, successorToken(presentedToken, nextId), meta, now)) };
}

/** Logout: revokes the family of the presented refresh token (no-op when unknown). */
export async function revokeSessionByToken(store: SessionStore, presentedToken: string, now: Date = new Date()): Promise<string | null> {
  if (typeof presentedToken !== 'string' || !presentedToken) return null;
  const row = await store.findSessionByHash(hashRefreshToken(presentedToken));
  if (!row) return null;
  await store.revokeFamily(row.familyId, now);
  return row.familyId;
}
