import {
  type BrokerRequestOptions, type GateAccountProduct, type GateAccountRecord, type GateAccountStore,
  accountRequest, GateAccountError, GateBrokerClient, gateNotConfigured, isBrokerConfigured,
  isGateAccountError, normalizeEvmAddress, resolveRegisteredWallet,
} from '@backspace/markets/server';
import prisma from '@src/api2/prisma';

export { parseAccountProduct } from '@backspace/markets/server';

function accountRecord({ chain, address, gateUserId, brokerUid, projectId, registeredAt, resolvedAt, active, signerProvider }: GateAccountRecord): GateAccountRecord {
  return { chain, address, gateUserId, brokerUid, projectId, registeredAt, resolvedAt, active, signerProvider };
}

function bindingConflict() {
  return new GateAccountError(409, 'gate_wallet_conflict', 'A different trading wallet is already linked.');
}

function accountStore(db: Pick<typeof prisma, 'gateAccount' | 'user'>): GateAccountStore {
  async function findUserId(authId: string) {
    const user = await db.user.findUnique({ where: { authId }, select: { id: true } });
    if (!user) throw new GateAccountError(404, 'user_not_found', 'Finish setting up your Backspace account first.');
    return user.id;
  }

  return {
    async findByAuthId(authId, chain) {
      const row = await db.gateAccount.findFirst({ where: { user: { authId }, chain } });
      return row ? accountRecord({ ...row, chain }) : null;
    },
    async ownerOfAddress(chain, address) {
      const row = await db.gateAccount.findUnique({
        where: { chain_address: { chain, address } }, select: { user: { select: { authId: true } } },
      });
      return row?.user.authId ?? null;
    },
    async reserve(authId, chain, address) {
      const userId = await findUserId(authId);
      const where = { userId_chain: { userId, chain } };
      const existing = await db.gateAccount.findUnique({ where });
      if (!existing) {
        await db.gateAccount.create({ data: { userId, chain, address } });
      } else if (existing.address !== address) {
        if (existing.registeredAt) throw bindingConflict();
        const updated = await db.gateAccount.updateMany({
          where: { userId, chain, address: existing.address, registeredAt: null },
          data: { address },
        });
        if (!updated.count) throw bindingConflict();
      }
    },
    async release(authId, chain, address) {
      const userId = await findUserId(authId);
      await db.gateAccount.deleteMany({ where: { userId, chain, address, registeredAt: null } });
    },
    async save(authId, record) {
      const userId = await findUserId(authId);
      const address = normalizeEvmAddress(record.address);
      if (!address) throw new GateAccountError(400, 'invalid_wallet_address', 'A valid EVM wallet address is required.');
      const { registeredAt, ...data } = { ...record, address };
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
      return new GateBrokerClient({
        syncClock: true,
        fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(8000) }),
      });
    } catch {
      throw gateNotConfigured();
    }
  },
};

// Serialize registration changes for a user across requests and server instances.
export async function withGateRegistration<T>(authId: string, action: (store: GateAccountStore) => Promise<T>): Promise<T> {
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE "authId" = ${authId} FOR NO KEY UPDATE`;
      try {
        return { value: await action(accountStore(tx)) };
      } catch (error) {
        if (!isGateAccountError(error)) throw error;
        // Commit the reservation state even when Gate's response is indeterminate.
        return { error };
      }
    }, { timeout: 30_000 });
    if ('error' in result) throw result.error;
    return result.value;
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') throw bindingConflict();
    throw error;
  }
}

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
  res.status(error.status).json({ error: error.message, code: error.code });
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
