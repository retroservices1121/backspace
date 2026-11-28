import {
  type WithdrawAttemptRecord, type WithdrawAttemptState, type WithdrawAttemptStore, type WithdrawConfirmation,
  GateAccountError, isTerminalWithdrawState,
} from '@backspace/markets/server';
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
    const updated = await prisma.gateWithdrawalAttempt.updateMany({
      where: {
        id: attemptId, userId: id, activeUserId: id, state: { in: from },
        ...(guard?.noEvent ? { eventId: null } : {}),
        // Claiming a send: the binding must still be live at claim time.
        ...(guard?.liveAt !== undefined ? { bindingExpiresAt: { gt: new Date(guard.liveAt) } } : {}),
        // No send may still be within its settle window.
        ...(guard?.quietSince !== undefined ? { OR: [{ lastSendAt: null }, { lastSendAt: { lte: new Date(guard.quietSince) } }] } : {}),
      },
      data: { ...columns(patch), ...(terminal ? { activeUserId: null } : {}) },
    });
    if (!updated.count) return null;
    const row = await prisma.gateWithdrawalAttempt.findUnique({ where: { id: attemptId } });
    return row ? record(row) : null;
  },
};
