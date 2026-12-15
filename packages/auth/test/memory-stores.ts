// In-memory implementations of the store interfaces, for tests only.
import type { LinkStore, OtpRecord, OtpStore, PrincipalRecord, SessionRecord, SessionStore, ExistingUserMatch } from '../src';

export class MemorySessionStore implements SessionStore {
  rows = new Map<string, SessionRecord>();
  async createSession(data: Parameters<SessionStore['createSession']>[0]): Promise<SessionRecord> {
    const row: SessionRecord = { id: data.id, familyId: data.familyId, principalId: data.principalId, refreshTokenHash: data.refreshTokenHash, expiresAt: data.expiresAt, revokedAt: null, replacedById: null };
    this.rows.set(row.id, row);
    return { ...row };
  }
  async findSessionByHash(hash: string) {
    for (const row of this.rows.values()) if (row.refreshTokenHash === hash) return { ...row };
    return null;
  }
  async markRotated(id: string, replacedById: string, now: Date) {
    const row = this.rows.get(id);
    if (!row || row.revokedAt) return false;
    row.revokedAt = now;
    row.replacedById = replacedById;
    return true;
  }
  async revokeFamily(familyId: string, now: Date) {
    for (const row of this.rows.values()) if (row.familyId === familyId && !row.revokedAt) row.revokedAt = now;
  }
  async isFamilyActive(familyId: string) {
    for (const row of this.rows.values()) if (row.familyId === familyId && !row.revokedAt) return true;
    return false;
  }
}

type OtpRow = OtpRecord & { email: string; createdAt: Date; consumedAt: Date | null; ip: string | null };

export class MemoryOtpStore implements OtpStore {
  rows: OtpRow[] = [];
  events: { key: string; at: Date }[] = [];
  private seq = 0;
  async countSendsByEmailSince(email: string, since: Date) { return this.rows.filter((r) => r.email === email && r.createdAt >= since).length; }
  async latestSendAtByEmail(email: string) {
    const rows = this.rows.filter((r) => r.email === email).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return rows[0]?.createdAt ?? null;
  }
  async countSendsByIpSince(ip: string, since: Date) { return this.rows.filter((r) => r.ip === ip && r.createdAt >= since).length; }
  async invalidateActiveCodes(email: string, now: Date) {
    for (const r of this.rows) if (r.email === email && !r.consumedAt && r.expiresAt > now) r.expiresAt = now;
  }
  async createCode(data: { email: string; codeHash: string; expiresAt: Date; ip: string | null; now: Date }) {
    this.rows.push({ id: String(++this.seq), email: data.email, codeHash: data.codeHash, attempts: 0, expiresAt: data.expiresAt, createdAt: data.now, consumedAt: null, ip: data.ip });
  }
  async findActiveCode(email: string, now: Date) {
    const rows = this.rows.filter((r) => r.email === email && !r.consumedAt && r.expiresAt > now).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const r = rows[0];
    return r ? { id: r.id, codeHash: r.codeHash, attempts: r.attempts, expiresAt: r.expiresAt } : null;
  }
  async incrementAttempts(id: string) { const r = this.rows.find((x) => x.id === id)!; r.attempts += 1; return r.attempts; }
  async consumeCode(id: string, now: Date) { const r = this.rows.find((x) => x.id === id); if (!r || r.consumedAt) return false; r.consumedAt = now; return true; }
  async countRateEventsSince(key: string, since: Date) { return this.events.filter((e) => e.key === key && e.at >= since).length; }
  async recordRateEvent(key: string, now: Date) { this.events.push({ key, at: now }); }
}

export class MemoryLinkStore implements LinkStore {
  principals = new Map<string, PrincipalRecord & { createdAt: Date }>();
  identities: { principalId: string; provider: string; subject: string; email: string | null; emailVerified: boolean }[] = [];
  users: { userId: string; authId: string; privateEmail: string | null }[] = [];
  links: (ExistingUserMatch & { principalId: string; provider: string })[] = [];
  async isPendingGoogleSignup(id: string) {
    const rows = this.identities.filter(i => i.principalId === id);
    return rows.length === 1 && rows[0]?.provider === 'google' && !this.users.some(u => u.authId === id);
  }
  async transferGoogleSignup(from: string, to: string) {
    this.identities.find(i => i.principalId === from)!.principalId = to;
    this.principals.get(from)!.disabledAt = new Date();
  }
  async findIdentity(provider: string, subject: string) {
    const row = this.identities.find((i) => i.provider === provider && i.subject === subject);
    return row ? { principalId: row.principalId } : null;
  }
  async touchIdentity() { /* no-op */ }
  async findPrincipal(id: string) { const p = this.principals.get(id); return p ? { ...p } : null; }
  async findPrincipalByEmail(email: string) {
    const list = [...this.principals.values()].filter((p) => p.email === email && p.emailVerified).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return list[0] ? { ...list[0] } : null;
  }
  async findUsersByPrivateEmail(email: string) {
    return this.users.filter((u) => u.privateEmail?.toLowerCase() === email.toLowerCase()).map((u) => ({ userId: u.userId, authId: u.authId }));
  }
  async createPrincipal(data: { id: string; email: string | null; emailVerified: boolean; now: Date }) {
    if (this.principals.has(data.id)) throw new Error('duplicate principal');
    const row = { id: data.id, email: data.email, emailVerified: data.emailVerified, disabledAt: null, createdAt: data.now };
    this.principals.set(row.id, row);
    return { ...row };
  }
  async setPrincipalEmail(id: string, email: string) { const p = this.principals.get(id)!; p.email = email; p.emailVerified = true; }
  async createIdentity(data: { principalId: string; provider: string; subject: string; email: string | null; emailVerified: boolean }) {
    if (this.identities.some((i) => i.provider === data.provider && i.subject === data.subject)) throw new Error('duplicate identity');
    this.identities.push({ ...data });
  }
  async recordExistingUserLink(data: ExistingUserMatch & { principalId: string; provider: string }) { this.links.push(data); }
}
