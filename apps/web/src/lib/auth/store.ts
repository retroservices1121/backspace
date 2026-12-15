// Prisma-backed implementations of the @backspace/auth store interfaces.
// Server-only.

import type { LinkStore, OtpStore, SessionStore } from '@backspace/auth';
import type { Prisma } from '@prisma/client';
import prisma from '@src/api2/prisma';

export function stores(db: Prisma.TransactionClient) {
  const sessionStore: SessionStore = {
    async createSession(data) {
      return db.authSession.create({
        data: {
          id: data.id,
          familyId: data.familyId,
          principalId: data.principalId,
          refreshTokenHash: data.refreshTokenHash,
          expiresAt: data.expiresAt,
          createdAt: data.now,
          lastUsedAt: data.now,
          userAgent: data.userAgent ? data.userAgent.slice(0, 512) : null,
          ip: data.ip,
        },
      });
    },
    async findSessionByHash(refreshTokenHash) {
      return db.authSession.findUnique({ where: { refreshTokenHash } });
    },
    async markRotated(id, replacedById, now) {
      const { count } = await db.authSession.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: now, replacedById, lastUsedAt: now },
      });
      return count === 1;
    },
    async revokeFamily(familyId, now) {
      await db.authSession.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: now } });
    },
  };

  const otpStore: OtpStore = {
    countSendsByEmailSince: (email, since) => db.emailOtp.count({ where: { email, createdAt: { gte: since } } }),
    async latestSendAtByEmail(email) {
      const row = await db.emailOtp.findFirst({ where: { email }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
      return row?.createdAt ?? null;
    },
    countSendsByIpSince: (ip, since) => db.emailOtp.count({ where: { ip, createdAt: { gte: since } } }),
    async invalidateActiveCodes(email, now) {
      await db.emailOtp.updateMany({ where: { email, consumedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    },
    async createCode(data) {
      await db.emailOtp.create({ data: { email: data.email, codeHash: data.codeHash, expiresAt: data.expiresAt, ip: data.ip, createdAt: data.now } });
    },
    findActiveCode: (email, now) => db.emailOtp.findFirst({
      where: { email, consumedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, codeHash: true, attempts: true, expiresAt: true },
    }),
    async incrementAttempts(id) {
      const row = await db.emailOtp.update({ where: { id }, data: { attempts: { increment: 1 } }, select: { attempts: true } });
      return row.attempts;
    },
    async consumeCode(id, now) {
      const { count } = await db.emailOtp.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: now } });
      return count === 1;
    },
    countRateEventsSince: (key, since) => db.authRateLimitEvent.count({ where: { key, createdAt: { gte: since } } }),
    async recordRateEvent(key, now) {
      await db.authRateLimitEvent.create({ data: { key, createdAt: now } });
    },
  };

  function linkStore(audit: { ip: string | null; userAgent: string | null }): LinkStore {
    return {
      async isPendingGoogleSignup(id) {
        const identities = await db.authIdentity.findMany({ where: { principalId: id }, select: { provider: true }, take: 2 });
        return identities.length === 1 && identities[0].provider === 'google' &&
          !(await db.user.findUnique({ where: { authId: id }, select: { id: true } }));
      },
      async transferGoogleSignup(from, to) {
        const { count } = await db.authIdentity.updateMany({
          where: { principalId: from, provider: 'google' }, data: { principalId: to },
        });
        if (count !== 1) throw new Error('Google signup changed during recovery');
        const now = new Date();
        await db.authSession.updateMany({ where: { principalId: from, revokedAt: null }, data: { revokedAt: now } });
        await db.authPrincipal.update({ where: { id: from }, data: { disabledAt: now } });
      },
      findIdentity: (provider, subject) => db.authIdentity.findUnique({
        where: { provider_providerSubject: { provider, providerSubject: subject } },
        select: { principalId: true },
      }),
      async touchIdentity(provider, subject, data) {
        await db.authIdentity.update({
          where: { provider_providerSubject: { provider, providerSubject: subject } },
          // Apple only sends the email on the first sign-in: never blank a stored one.
          data: { lastUsedAt: data.now, ...(data.email ? { email: data.email, emailVerified: data.emailVerified } : {}) },
        });
      },
      findPrincipal: (id) => db.authPrincipal.findUnique({ where: { id }, select: { id: true, email: true, emailVerified: true, disabledAt: true } }),
      findPrincipalByEmail: (email) => db.authPrincipal.findFirst({
        where: { email, emailVerified: true },
        select: { id: true, email: true, emailVerified: true, disabledAt: true },
      }),
      async findUsersByPrivateEmail(email) {
        // ILIKE treats underscores and percent signs in addresses as wildcards.
        return db.$queryRaw<Array<{ userId: string; authId: string }>>`
          SELECT u."id"::text AS "userId", u."authId"
          FROM "User" u JOIN "Private" p ON p."userId" = u."id"
          WHERE lower(p."email") = lower(${email}) AND left(u."authId", 3) <> 'bs_'
          LIMIT 2
        `;
      },
      createPrincipal: (data) => db.authPrincipal.create({
        data: { id: data.id, email: data.email, emailVerified: data.emailVerified, createdAt: data.now },
        select: { id: true, email: true, emailVerified: true, disabledAt: true },
      }),
      async setPrincipalEmail(id, email) {
        await db.authPrincipal.update({ where: { id }, data: { email, emailVerified: true } });
      },
      async createIdentity(data) {
        await db.authIdentity.create({
          data: {
            principalId: data.principalId,
            provider: data.provider,
            providerSubject: data.subject,
            email: data.email,
            emailVerified: data.emailVerified,
            createdAt: data.now,
            lastUsedAt: data.now,
          },
        });
      },
      async recordExistingUserLink(data) {
        // Auditable trail of the account claim (replaces the old
        // /api/auth/claim authId rewrite: User.authId is left unchanged).
        await db.auditLog.create({
          data: {
            actor: { connect: { id: BigInt(data.userId) } },
            target: { connect: { id: BigInt(data.userId) } },
            action: 'user.claim_account',
            payload: { authId: data.authId, principalId: data.principalId, provider: data.provider, matchedOn: 'verified_email' },
            ipAddress: audit.ip,
            userAgent: audit.userAgent,
          },
        });
      },
    };
  }

  return { sessionStore, otpStore, linkStore };
}

export const { sessionStore } = stores(prisma);

// Keep token replacement, OTP limits and first-time identity linking atomic.
// Only database work belongs here. Delivery and cookie writes run after commit.
export async function authTransaction<T>(work: (db: ReturnType<typeof stores>) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction((tx) => work(stores(tx)), { isolationLevel: 'Serializable' });
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (attempt >= 3 || (code !== 'P2034' && code !== 'P2002')) throw error;
    }
  }
}

/** Only the principal address has passed ownership checks. */
export async function principalEmail(authId: string): Promise<string | null> {
  const principal = await prisma.authPrincipal.findUnique({
    where: { id: authId },
    select: { email: true, emailVerified: true },
  });
  return principal?.emailVerified ? principal.email?.toLowerCase() ?? null : null;
}
