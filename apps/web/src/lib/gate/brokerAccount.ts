import {
  type BrokerRequestOptions, type GateAccountProduct, type GateAccountRecord, type GateAccountStore,
  accountRequest, GateAccountError, GateBrokerClient,   gateNotConfigured, isBrokerConfigured,
  isGateAccountError, normalizeEvmAddress, resolveRegisteredWallet,
} from '@backspace/markets/server';
import prisma from '@src/api2/prisma';

export { parseAccountProduct } from '@backspace/markets/server';

function accountRecord({ chain, address, gateUserId, brokerUid, projectId, registeredAt, resolvedAt, active, signerProvider }: GateAccountRecord): GateAccountRecord {
  return { chain, address, gateUserId, brokerUid, projectId, registeredAt, resolvedAt, active, signerProvider };
}

async function findUserId(authId: string) {
  const user = await prisma.user.findUnique({ where: { authId }, select: { id: true } });
  if (!user) throw new GateAccountError(404, 'user_not_found', 'Finish setting up your Backspace account first.');
  return user.id;
}

function bindingConflict() {
  return new GateAccountError(409, 'gate_wallet_conflict', 'A different trading wallet is already linked.');
}

const store: GateAccountStore = {
  async findByAuthId(authId, chain) {
    const row = await prisma.gateAccount.findFirst({ where: { user: { authId }, chain } });
    return row ? accountRecord({ ...row, chain }) : null;
  },
  async ownerOfAddress(chain, address) {
    const row = await prisma.gateAccount.findUnique({
      where: { chain_address: { chain, address } }, select: { user: { select: { authId: true } } },
    });
    return row?.user.authId ?? null;
  },
  async reserve(authId, chain, address) {
    const userId = await findUserId(authId);
    try {
      await prisma.gateAccount.create({ data: { userId, chain, address } });
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error;
      const existing = await prisma.gateAccount.findUnique({
        where: { userId_chain: { userId, chain } }, select: { address: true },
      });
      if (existing?.address !== address) throw bindingConflict();
    }
  },
  async save(authId, record) {
    const userId = await findUserId(authId);
    const address = normalizeEvmAddress(record.address);
    if (!address) throw new GateAccountError(400, 'invalid_wallet_address', 'A valid EVM wallet address is required.');
    const { registeredAt, ...data } = { ...record, address };
    const where = { userId, chain: record.chain, address };
    if (registeredAt) {
      await prisma.gateAccount.updateMany({ where: { ...where, registeredAt: null }, data: { ...data, registeredAt } });
    }
    const updated = await prisma.gateAccount.updateMany({ where, data });
    if (!updated.count) throw bindingConflict();
    const row = await prisma.gateAccount.findUniqueOrThrow({ where: { userId_chain: { userId, chain: record.chain } } });
    return accountRecord({ ...row, chain: record.chain });
  },
};

export const gateAccountDeps = {
  store,
  configured: isBrokerConfigured,
  client: () => {
    try {
      return new GateBrokerClient({ syncClock: true });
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
