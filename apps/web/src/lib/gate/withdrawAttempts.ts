import {
  type WithdrawAttemptRecord, type WithdrawAttemptState, type WithdrawAttemptStore, type WithdrawConfirmation,
  type WithdrawTransitionGuard,
  GateAccountError, isTerminalWithdrawState,
} from '@backspace/markets/server';
import { Prisma } from '@prisma/client';
import prisma from '@src/api2/prisma';

type Row = NonNullable<Awaited<ReturnType<typeof prisma.gateWithdrawalAttempt.findFirst>>>;

function record(row: Row): WithdrawAttemptRecord {
  const time = (value: Date | null) => (value ? value.getTime() : null);
  return {
    id: row.id,
    state: row.state as WithdrawAttemptState,
    terms: row.terms as unknown as WithdrawConfirmation,
    previewExpiresAt: row.previewExpiresAt.getTime(),
    bindingExpiresAt: time(row.bindingExpiresAt),
    gateTimestamp: row.gateTimestamp === null ? null : Number(row.gateTimestamp),
    typedDataHash: row.typedDataHash,
    signatureHash: row.signatureHash,
    eventId: row.eventId,
    gateStatus: row.gateStatus,
    submittedAt: time(row.submittedAt),
    lastSendAt: time(row.lastSendAt),
    createdAt: row.createdAt.getTime(),
  };
}

function columns(patch: Partial<WithdrawAttemptRecord>) {
  const date = (value: number | null | undefined) => (value === undefined ? undefined : value === null ? null : new Date(value));
  return {
    state: patch.state,
    terms: patch.terms as never,
    network: patch.terms?.network,
    previewExpiresAt: patch.previewExpiresAt === undefined ? undefined : new Date(patch.previewExpiresAt),
    bindingExpiresAt: date(patch.bindingExpiresAt),
    gateTimestamp: patch.gateTimestamp === undefined ? undefined : patch.gateTimestamp === null ? null : BigInt(patch.gateTimestamp),
    typedDataHash: patch.typedDataHash,
    signatureHash: patch.signatureHash,
    eventId: patch.eventId,
    gateStatus: patch.gateStatus,
    submittedAt: date(patch.submittedAt),
    lastSendAt: date(patch.lastSendAt),
  };
}

const pending = () => new GateAccountError(409, 'withdraw_pending', 'A withdrawal is already in progress. Wait for it to finish, or resume it.');

async function userId(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } });
  if (!user) throw new GateAccountError(404, 'user_not_found', 'Finish setting up your Backspace account first.');
  return user.id;
}

/**
 * Columns are TIMESTAMP(3) holding UTC. The clock-guarded write compares and
 * stamps with one database wall-clock sample taken after the row lock:
 * `clock_timestamp()`, never `CURRENT_TIMESTAMP` / `now()` /
 * `statement_timestamp()`, which are fixed at transaction or statement start
 * and so predate any wait for the lock. Truncated to the column precision so
 * the value compared is exactly the value stored.
 */
const DB_WALL_CLOCK_SAMPLE = Prisma.sql`SELECT date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS "at"`;

/**
 * Compare-and-set whose clock conditions are evaluated against the database
 * clock at the write. Only `state` and
 * `signatureHash` may be patched here; send times come from the same clock.
 *
 * One transaction: lock the row (`SELECT ... FOR UPDATE`), then sample the
 * wall clock once, then UPDATE comparing and stamping with that one sample.
 * A write that waited on the lock past `bindingExpiresAt` therefore claims
 * nothing and stamps nothing, and a quiet check is never measured against a
 * stale transaction-start time.
 */
async function clockGuardedUpdate(
  id: bigint, attemptId: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>,
  guard: WithdrawTransitionGuard, terminal: boolean,
): Promise<WithdrawAttemptRecord | null> {
  if (!from.length) return null;
  if (Object.keys(patch).some((key) => key !== 'state' && key !== 'signatureHash')) {
    throw new Error('Unsupported clock-guarded withdrawal attempt patch');
  }
  // `sample."at"` is the single post-lock wall-clock sample (see the UPDATE's FROM).
  const at = Prisma.sql`sample."at"`;
  const sets: Prisma.Sql[] = [Prisma.sql`"updatedAt" = ${at}`];
  if (patch.state !== undefined) sets.push(Prisma.sql`"state" = ${patch.state}`);
  if (patch.signatureHash !== undefined) sets.push(Prisma.sql`"signatureHash" = ${patch.signatureHash}`);
  if (terminal) sets.push(Prisma.sql`"activeUserId" = NULL`);
  if (guard.claimSend !== undefined) sets.push(Prisma.sql`"lastSendAt" = ${at}`);
  if (guard.claimSend === 'first') sets.push(Prisma.sql`"submittedAt" = ${at}`);

  const conditions: Prisma.Sql[] = [
    Prisma.sql`"id" = ${attemptId}`,
    Prisma.sql`"userId" = ${id}`,
    Prisma.sql`"activeUserId" = ${id}`,
    Prisma.sql`"state" IN (${Prisma.join(from)})`,
  ];
  if (guard.noEvent) conditions.push(Prisma.sql`"eventId" IS NULL`);
  if (guard.claimSend !== undefined) conditions.push(Prisma.sql`"bindingExpiresAt" > ${at}`);
  if (guard.claimSend === 'first') conditions.push(Prisma.sql`"submittedAt" IS NULL`);
  if (guard.quietFor !== undefined) {
    const ms = Math.max(0, Math.ceil(guard.quietFor));
    conditions.push(Prisma.sql`(COALESCE("lastSendAt", "submittedAt") IS NULL OR COALESCE("lastSendAt", "submittedAt") <= ${at} - (${ms}::double precision * INTERVAL '1 millisecond'))`);
  }
  if (guard.bindingQuietFor !== undefined) {
    const ms = guard.bindingQuietFor;
    conditions.push(Prisma.sql`("submittedAt" IS NULL OR "bindingExpiresAt" IS NULL OR "bindingExpiresAt" <= ${at} - (${ms}::double precision * INTERVAL '1 millisecond'))`);
  }
  return prisma.$transaction(async (tx) => {
    // 1. Lock the row first, so the clock is sampled only after any lock wait.
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "GateWithdrawalAttempt" WHERE "id" = ${attemptId} AND "userId" = ${id} FOR UPDATE`;
    if (!locked.length) return null;
    // 2 + 3. Sample the wall clock once (a one-row CTE, evaluated once since
    // clock_timestamp() is volatile) and compare-and-stamp with it. The row
    // is already locked by this transaction, so this statement cannot wait.
    const [updated] = await tx.$queryRaw<Array<Row & { sendClaim: string }>>`
      WITH sample AS (${DB_WALL_CLOCK_SAMPLE})
      UPDATE "GateWithdrawalAttempt" SET ${Prisma.join(sets)}
      FROM sample
      WHERE ${Prisma.join(conditions, ' AND ')}
      RETURNING "GateWithdrawalAttempt".*, "GateWithdrawalAttempt".xmin::text AS "sendClaim"`;
    if (!updated) return null;
    // A row version distinguishes even two replays claimed in the same millisecond.
    return { ...record(updated), sendClaim: updated.sendClaim };
  });
}

/**
 * Durable active withdrawal attempt per user. The unique activeUserId
 * column makes "one active attempt" hold across requests, tabs, devices and
 * server instances; state changes are compare-and-set.
 */
export const gateWithdrawAttemptStore: WithdrawAttemptStore = {
  async readClock() {
    const [sample] = await prisma.$queryRaw<Array<{ at: Date }>>(DB_WALL_CLOCK_SAMPLE);
    return sample.at.getTime();
  },
  async sendDispatchBudget(authId, attemptId, claim, dispatchWindow) {
    const id = await userId(authId);
    return prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<Array<{ bindingExpiresAt: Date | null; lastSendAt: Date | null }>>`
        SELECT "bindingExpiresAt", "lastSendAt"
        FROM "GateWithdrawalAttempt"
        WHERE "id" = ${attemptId} AND "userId" = ${id} AND "activeUserId" = ${id}
          AND "state" IN ('submitted', 'unconfirmed') AND "eventId" IS NULL
          AND xmin::text = ${claim}
        FOR UPDATE`;
      if (!locked?.bindingExpiresAt || !locked.lastSendAt) return null;
      const [sample] = await tx.$queryRaw<Array<{ at: Date }>>(DB_WALL_CLOCK_SAMPLE);
      return Math.min(locked.bindingExpiresAt.getTime(), locked.lastSendAt.getTime() + dispatchWindow) - sample.at.getTime();
    });
  },
  async findActive(authId) {
    const row = await prisma.gateWithdrawalAttempt.findFirst({ where: { activeUserId: await userId(authId) } });
    return row ? record(row) : null;
  },
  async findOtherAttemptEventIds(authId, attemptId, eventIds) {
    const rows = await prisma.gateWithdrawalAttempt.findMany({
      where: { userId: await userId(authId), id: { not: attemptId }, eventId: { in: eventIds } },
      select: { eventId: true },
    });
    return rows.flatMap(({ eventId }) => eventId === null ? [] : [eventId]);
  },
  async create(authId, attempt) {
    const id = await userId(authId);
    try {
      const row = await prisma.gateWithdrawalAttempt.create({
        data: {
          ...columns(attempt),
          id: attempt.id,
          userId: id,
          activeUserId: id,
          state: attempt.state,
          network: attempt.terms.network,
          terms: attempt.terms as never,
          previewExpiresAt: new Date(attempt.previewExpiresAt),
          createdAt: new Date(attempt.createdAt),
        },
      });
      return record(row);
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw pending();
      throw error;
    }
  },
  async transition(authId, attemptId, from, patch, guard) {
    const id = await userId(authId);
    const terminal = patch.state !== undefined && isTerminalWithdrawState(patch.state);
    if (guard?.claimSend !== undefined || guard?.quietFor !== undefined || guard?.bindingQuietFor !== undefined) {
      // Clock-guarded: lock the row, then compare and stamp with one
      // post-lock database wall-clock sample, so a late write can neither
      // start a send after the binding expired nor backdate the send it records.
      return clockGuardedUpdate(id, attemptId, from, patch, guard, terminal);
    } else {
      const updated = await prisma.gateWithdrawalAttempt.updateMany({
        where: {
          id: attemptId, userId: id, activeUserId: id, state: { in: from },
          ...(guard?.noEvent ? { eventId: null } : {}),
        },
        data: { ...columns(patch), ...(terminal ? { activeUserId: null } : {}) },
      });
      if (!updated.count) return null;
    }
    const row = await prisma.gateWithdrawalAttempt.findUnique({ where: { id: attemptId } });
    return row ? record(row) : null;
  },
};
