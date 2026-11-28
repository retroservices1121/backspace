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

/** Columns are TIMESTAMP(3) holding UTC; compare and write the database clock in UTC. */
const DB_NOW = Prisma.sql`(CURRENT_TIMESTAMP AT TIME ZONE 'UTC')`;

/**
 * Compare-and-set whose clock conditions (`claimSend`, `quietFor`) are
 * evaluated against the database clock at the write. Only `state` and
 * `signatureHash` may be patched here; send times come from the same clock.
 */
async function clockGuardedUpdate(
  id: bigint, attemptId: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>,
  guard: WithdrawTransitionGuard, terminal: boolean,
): Promise<boolean> {
  if (!from.length) return false;
  if (Object.keys(patch).some((key) => key !== 'state' && key !== 'signatureHash')) {
    throw new Error('Unsupported clock-guarded withdrawal attempt patch');
  }
  const sets: Prisma.Sql[] = [Prisma.sql`"updatedAt" = ${DB_NOW}`];
  if (patch.state !== undefined) sets.push(Prisma.sql`"state" = ${patch.state}`);
  if (patch.signatureHash !== undefined) sets.push(Prisma.sql`"signatureHash" = ${patch.signatureHash}`);
  if (terminal) sets.push(Prisma.sql`"activeUserId" = NULL`);
  if (guard.claimSend !== undefined) sets.push(Prisma.sql`"lastSendAt" = ${DB_NOW}`);
  if (guard.claimSend === 'first') sets.push(Prisma.sql`"submittedAt" = ${DB_NOW}`);

  const conditions: Prisma.Sql[] = [
    Prisma.sql`"id" = ${attemptId}`,
    Prisma.sql`"userId" = ${id}`,
    Prisma.sql`"activeUserId" = ${id}`,
    Prisma.sql`"state" IN (${Prisma.join(from)})`,
  ];
  if (guard.noEvent) conditions.push(Prisma.sql`"eventId" IS NULL`);
  if (guard.claimSend !== undefined) conditions.push(Prisma.sql`"bindingExpiresAt" > ${DB_NOW}`);
  if (guard.claimSend === 'first') conditions.push(Prisma.sql`"submittedAt" IS NULL`);
  if (guard.quietFor !== undefined) {
    const ms = Math.max(0, Math.ceil(guard.quietFor));
    conditions.push(Prisma.sql`("lastSendAt" IS NULL OR "lastSendAt" <= ${DB_NOW} - (${ms}::double precision * INTERVAL '1 millisecond'))`);
  }
  const count = await prisma.$executeRaw`
    UPDATE "GateWithdrawalAttempt" SET ${Prisma.join(sets)} WHERE ${Prisma.join(conditions, ' AND ')}`;
  return count > 0;
}

/**
 * Durable active withdrawal attempt per user. The unique activeUserId
 * column makes "one active attempt" hold across requests, tabs, devices and
 * server instances; state changes are compare-and-set.
 */
export const gateWithdrawAttemptStore: WithdrawAttemptStore = {
  async findActive(authId) {
    const row = await prisma.gateWithdrawalAttempt.findFirst({ where: { activeUserId: await userId(authId) } });
    return row ? record(row) : null;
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
    if (guard?.claimSend !== undefined || guard?.quietFor !== undefined) {
      // Clock-guarded: compare and stamp with the database clock in the
      // statement itself, so a late write can neither start a send after
      // the binding expired nor backdate the send it records.
      const updated = await clockGuardedUpdate(id, attemptId, from, patch, guard, terminal);
      if (!updated) return null;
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
