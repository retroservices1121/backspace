import {
  type BrokerRequestOptions, type GateAccountProduct, type GateAccountRecord, type GateAccountStore,
  accountRequest, BROKER_REQUEST_TIMEOUT_MS, GateAccountError, GateBrokerClient, gateNotConfigured, isBrokerConfigured,
  isGateAccountError, normalizeEvmAddress, REGISTRATION_IN_FLIGHT_SECONDS, resolveRegisteredWallet,
} from '@backspace/markets/server';
import prisma from '@src/api2/prisma';

export { parseAccountProduct } from '@backspace/markets/server';

/**
 * Store record for the markets package. `registerToken` is server-internal
 * (it ties a wallet-switch release to the reconciled generation) and is only
 * included for findByAuthId; HTTP routes pick their own client-safe fields.
 */
function accountRecord({
  chain, address, gateUserId, brokerUid, projectId, registeredAt, resolvedAt, active, signerProvider, registerPendingUntil, registerToken,
}: GateAccountRecord, withToken = false): GateAccountRecord {
  const record: GateAccountRecord = { chain, address, gateUserId, brokerUid, projectId, registeredAt, resolvedAt, active, signerProvider, registerPendingUntil };
  return withToken ? { ...record, registerToken: registerToken ?? null } : record;
}

function bindingConflict() {
  return new GateAccountError(409, 'gate_wallet_conflict', 'A different trading wallet is already linked.');
}

const USER_LOCK_TRANSACTION_TIMEOUT_MS = 5_000;

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * Short transaction holding this user's row lock, so reservation changes for
 * one user are serialized across requests and server instances. Never call
 * Gate (or anything slow) inside `action`: each step commits on its own.
 */
async function withUserLock<T>(authId: string, action: (tx: Tx, userId: bigint) => Promise<T>): Promise<T> {
  try {
    return await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: bigint }>>`SELECT id FROM "User" WHERE "authId" = ${authId} FOR NO KEY UPDATE`;
      if (!rows[0]) throw new GateAccountError(404, 'user_not_found', 'Finish setting up your Backspace account first.');
      return action(tx, rows[0].id);
    }, { timeout: USER_LOCK_TRANSACTION_TIMEOUT_MS });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw bindingConflict();
    throw error;
  }
}

async function registrationClock(db: Pick<Tx, '$queryRaw'>): Promise<number> {
  const [sample] = await db.$queryRaw<Array<{ at: Date }>>`SELECT date_trunc('milliseconds', clock_timestamp() AT TIME ZONE 'UTC') AS "at"`;
  return sample.at.getTime();
}

function accountStore(db: typeof prisma): GateAccountStore {
  async function findUserId(authId: string) {
    const user = await db.user.findUnique({ where: { authId }, select: { id: true } });
    if (!user) throw new GateAccountError(404, 'user_not_found', 'Finish setting up your Backspace account first.');
    return user.id;
  }

  return {
    async findByAuthId(authId, chain) {
      const row = await db.gateAccount.findFirst({ where: { user: { authId }, chain } });
      return row ? accountRecord({ ...row, chain }, true) : null;
    },
    async ownerOfAddress(chain, address) {
      const row = await db.gateAccount.findUnique({
        where: { chain_address: { chain, address } }, select: { user: { select: { authId: true } } },
      });
      return row?.user.authId ?? null;
    },
    registrationClock: () => registrationClock(db),
    // Committed before users/register is sent.
    async reserve(authId, chain, address, token) {
      return withUserLock(authId, async (tx, userId) => {
        const where = { userId_chain: { userId, chain } };
        const existing = await tx.gateAccount.findUnique({ where });
        if (existing && existing.address !== address) {
          // Never overwrite another reservation here: Gate may already have registered it.
          // The caller reconciles with Gate and releases a confirmed-unregistered wallet first.
          throw bindingConflict();
        }
        const at = await registrationClock(tx);
        const pending = existing?.registerPendingUntil?.getTime() ?? 0;
        const open = pending > at;
        // Another request still owns an open lease: it may be in flight, so never replace its token.
        if (open && existing?.registerToken) return null;
        // Allow the full lease window even if the write and commit use the remaining transaction time.
        const until = new Date(Math.max(pending, at + REGISTRATION_IN_FLIGHT_SECONDS * 1000 + USER_LOCK_TRANSACTION_TIMEOUT_MS));
        const data = { registerToken: token, registerPendingUntil: until };
        if (existing) await tx.gateAccount.update({ where, data });
        else await tx.gateAccount.create({ data: { userId, chain, address, ...data } });
        return { inherited: open, until };
      });
    },
    async registerDispatchBudget(authId, chain, address, token, registered) {
      return withUserLock(authId, async (tx, userId) => {
        // Also lock the account row against finishRegister and save.
        const [row] = await tx.$queryRaw<Array<{ registerPendingUntil: Date | null }>>`
          SELECT "registerPendingUntil" FROM "GateAccount"
          WHERE "userId" = ${userId} AND chain = ${chain} AND address = ${address}
            AND "registerToken" = ${token} AND ("registeredAt" IS NOT NULL) = ${registered}
          FOR NO KEY UPDATE
        `;
        if (!row?.registerPendingUntil) return null;
        const at = await registrationClock(tx);
        return row.registerPendingUntil.getTime() - at - 2 * BROKER_REQUEST_TIMEOUT_MS;
      });
    },
    async finishRegister(authId, chain, address, token, settled) {
      const userId = await findUserId(authId);
      await db.gateAccount.updateMany({
        where: { userId, chain, address, registerToken: token },
        data: settled ? { registerToken: null, registerPendingUntil: null } : { registerToken: null },
      });
    },
    async release(authId, chain, address, guard) {
      return withUserLock(authId, async (tx, userId) => {
        const base = { userId, chain, address, registeredAt: null };
        // A wallet switch only releases the generation it reconciled, once that window has lapsed.
        if ('generation' in guard && guard.generation.registerPendingUntil
          && guard.generation.registerPendingUntil.getTime() > await registrationClock(tx)) return false;
        const released = await tx.gateAccount.deleteMany({
          where: 'token' in guard
            // The owning request, after Gate definitively rejected its own register.
            ? { ...base, registerToken: guard.token }
            : { ...base, registerToken: guard.generation.registerToken, registerPendingUntil: guard.generation.registerPendingUntil },
        });
        return released.count > 0;
      });
    },
    async save(authId, record) {
      const userId = await findUserId(authId);
      const address = normalizeEvmAddress(record.address);
      if (!address) throw new GateAccountError(400, 'invalid_wallet_address', 'A valid EVM wallet address is required.');
      // The in-flight marker is only changed by reserve/finishRegister/release.
      const { registeredAt, registerPendingUntil: _pending, registerToken: _token, ...data } = { ...record, address };
      const where = { userId, chain: record.chain, address };
      const completed = registeredAt && await db.gateAccount.updateMany({
        where: { ...where, registeredAt: null }, data: { ...data, registeredAt },
      });
      const updated = completed?.count ? completed : await db.gateAccount.updateMany({ where, data });
      if (!updated.count) throw bindingConflict();
      const row = await db.gateAccount.findUniqueOrThrow({ where: { userId_chain: { userId, chain: record.chain } } });
      return accountRecord({ ...row, chain: record.chain });
    },
  };
}

const store = accountStore(prisma);

export const gateAccountDeps = {
  store,
  configured: isBrokerConfigured,
  client: () => {
    try {
      // The client enforces its own request deadline (BROKER_REQUEST_TIMEOUT_MS).
      return new GateBrokerClient({ syncClock: true, requestTimeoutMs: 8000 });
    } catch {
      throw gateNotConfigured();
    }
  },
};

export function resolveGateWallet(authId: string) {
  return resolveRegisteredWallet(store, authId);
}

export function gateAccountRequest<T>(
  authId: string, product: GateAccountProduct, subpath: string,
  options: Omit<BrokerRequestOptions, 'walletAddress'> = {},
) {
  return accountRequest<T>(gateAccountDeps, authId, product, subpath, options);
}

export function sendGateAccountError(res: { status(code: number): { json(body: unknown): unknown } }, error: unknown): boolean {
  if (!isGateAccountError(error)) return false;
  res.status(error.status).json({ error: error.message, code: error.code, ...(error.details ? { details: error.details } : {}) });
  return true;
}

export function gateDeviceType(headers: Record<string, string | string[] | undefined>): 1 | 2 | 3 {
  const hint = headers['x-perp-device-type'];
  if (hint === '1' || hint === '2' || hint === '3') return Number(hint) as 1 | 2 | 3;
  const agent = String(headers['user-agent'] || '');
  if (/Android/i.test(agent)) return 1;
  if (/iPhone|iPad|iPod/i.test(agent)) return 2;
  return 3;
}
