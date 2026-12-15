// Run with pnpm exec tsx scripts/legacy-email.integration.ts against a disposable PostgreSQL database.
import assert from 'node:assert/strict';
import test from 'node:test';
import { stores } from '../src/lib/auth/store';

test('legacy email lookup treats _ and % literally and ignores case', async () => {
  const { prisma } = await import('@backspace/db');
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`CREATE TEMP TABLE "User" (id bigint, "authId" text) ON COMMIT DROP`;
    await tx.$executeRaw`CREATE TEMP TABLE "Private" ("userId" bigint, email text) ON COMMIT DROP`;
    await tx.$executeRaw`INSERT INTO "User" VALUES (1, 'legacy'), (2, 'literal'), (3, 'bs_new')`;
    await tx.$executeRaw`INSERT INTO "Private" VALUES
      (1, 'axb@example.com'), (2, 'A_B@example.com'), (3, 'a%b@example.com')`;
    const linkStore = stores(tx).linkStore({ ip: null, userAgent: null });
    assert.deepEqual(await linkStore.findUsersByPrivateEmail('a%b@example.com'), []);
    assert.deepEqual(await linkStore.findUsersByPrivateEmail('a_b@example.com'), [{ userId: '2', authId: 'literal' }]);
  });
});
