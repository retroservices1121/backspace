import type { Eip712TypedData } from './server/evm';
import type {
  DepositInstructions, FundingNetwork, FundingNetworkChoice, PreparedDeposit,
  PreparedEvmTransaction, WithdrawConfirmation,
} from './server/funding';
import type { GatePendingWithdrawal as ServerPendingWithdrawal, WithdrawAttemptView } from './server/withdraw';

export type { PreparedDeposit, PreparedEvmTransaction, WithdrawConfirmation };

export type GateApi = <T>(path: string, body?: unknown, idempotencyKey?: string) => Promise<T>;
export type GateTradingAccount = { configured: boolean; brokerConfigured: boolean; walletAuthConfigured: boolean; registered: boolean; address: string | null };
export type GateFundingOptions = {
  networks: FundingNetwork[];
  recommended: FundingNetworkChoice;
  recommendedWithdrawal: FundingNetworkChoice;
  instructions: DepositInstructions | null;
};

export type GateWalletSigner = {
  address: string;
  signMessage: (message: string) => Promise<string>;
  signTypedData: (data: Eip712TypedData) => Promise<string>;
  sendTransaction: (deposit: PreparedDeposit, transaction: PreparedEvmTransaction, key: string) => Promise<string>;
};

export async function registerGateWallet(api: GateApi, wallet: GateWalletSigner) {
  const challenge = await api<{ message: string; timestamp: number }>('/account/challenge', { address: wallet.address });
  const signature = await wallet.signMessage(challenge.message);
  return api('/account/register', { ...challenge, address: wallet.address, signature });
}

export function assertGateWallet(wallet: GateWalletSigner, bound: string) {
  if (wallet.address.toLowerCase() !== bound.toLowerCase()) {
    throw new Error('The embedded wallet differs from your registered trading wallet.');
  }
}

export type GateWithdrawPreview = { confirmation: WithdrawConfirmation; previewToken: string; expiresAt: number; attemptId: string };

/** Server view of the user's active withdrawal attempt (shared across tabs and devices). */
export type GateServerWithdrawal = WithdrawAttemptView;
export type GatePendingWithdrawal = ServerPendingWithdrawal;

export async function signGateWithdrawal(api: GateApi, wallet: GateWalletSigner, { confirmation, previewToken, attemptId }: GateWithdrawPreview) {
  assertGateWallet(wallet, confirmation.destination);
  const input = { attemptId, confirmation, previewToken, confirm: true as const };
  const bound = await api<{ attemptId: string; typedData: Eip712TypedData; timestamp: number; signToken: string; expiresAt: number }>(
    '/funding/withdraw/sign_data', input,
  );
  if (bound.attemptId !== attemptId) throw new Error('Gate signing data does not belong to this withdrawal review.');
  const signature = await wallet.signTypedData(bound.typedData);
  return { input: { ...input, timestamp: bound.timestamp, signToken: bound.signToken, signature }, expiresAt: bound.expiresAt };
}

/** The signed payload kept on the signing device so it can replay the same signature. */
export type GateWithdrawalAttempt = {
  input: { attemptId: string; confirmation: WithdrawConfirmation; previewToken: string; confirm: true; timestamp: number; signToken: string; signature: string };
  /** Replay window end (epoch ms) of the server sign binding. */
  expiresAt: number;
  eventId?: string;
};

export type GateWithdrawalStorage = {
  get: () => Promise<string | null>;
  set: (value: string) => Promise<void>;
  remove: () => Promise<void>;
};

export type GateWithdrawalActivity = {
  /** This device's signed payload for the server's active attempt, if it has one. */
  attempt: GateWithdrawalAttempt | null;
  server: GateServerWithdrawal | null;
  pending: GatePendingWithdrawal | null;
};

/**
 * Read the server's active attempt (the authority across devices) and keep
 * this device's signed payload only while it belongs to that attempt.
 */
export async function reconcileGateWithdrawal(api: GateApi, storage: GateWithdrawalStorage): Promise<GateWithdrawalActivity> {
  const { attempt: server, pending } = await api<{ attempt: GateServerWithdrawal | null; pending: GatePendingWithdrawal | null }>(
    '/funding/withdraw/pending',
  );
  const stored = await storage.get();
  let attempt: GateWithdrawalAttempt | null = null;
  try {
    attempt = stored ? JSON.parse(stored) as GateWithdrawalAttempt : null;
  } catch {
    attempt = null;
  }
  if (attempt && (!server || server.attemptId !== attempt.input.attemptId)) {
    await storage.remove();
    attempt = null;
  }
  return { attempt, server, pending };
}

/**
 * Submit (or replay) the signed attempt. Persisted before sending so a lost
 * response can only replay this same signature and timestamp.
 */
export async function submitGateWithdrawal(api: GateApi, storage: GateWithdrawalStorage, attempt: GateWithdrawalAttempt) {
  await storage.set(JSON.stringify(attempt));
  const result = await api<{ attemptId: string; event_id?: string; success: boolean; state: string }>('/funding/withdraw/submit', attempt.input);
  if (result.event_id) await storage.set(JSON.stringify({ ...attempt, eventId: result.event_id }));
  if (!result.success || !result.event_id) {
    throw new Error('Gate did not confirm this withdrawal yet. Backspace is checking its status; retry sends the same signed withdrawal.');
  }
  return result.event_id;
}

/** Discard a stuck or unsigned attempt so a new review can start. */
export async function discardGateWithdrawal(api: GateApi, storage: GateWithdrawalStorage, attemptId: string) {
  const result = await api<{ attempt: GateServerWithdrawal | null; pending: GatePendingWithdrawal | null }>('/funding/withdraw/discard', { attemptId });
  await storage.remove();
  return result;
}

/** What the funding UI should offer for the current withdrawal state. */
export function gateWithdrawalActions(activity: GateWithdrawalActivity | undefined, hasReview: boolean) {
  const server = activity?.server ?? null;
  const pending = activity?.pending ?? null;
  const local = activity?.attempt ?? null;
  return {
    /** No attempt and nothing pending at Gate: a new review may start. */
    canReview: Boolean(activity) && !server && !pending && !hasReview,
    /** This device holds the signed payload and the server will still accept it. */
    canRetry: Boolean(server && local && server.replayable),
    /** The open review on this device can be confirmed and signed. */
    canConfirm: Boolean(hasReview && server && server.state === 'previewed' && !pending),
    canDiscard: Boolean(server && server.discardable),
    stuck: Boolean(server && server.submitted && !server.eventId && !server.replayable),
    elsewhere: Boolean(server && !local && !hasReview && !server.submitted),
  };
}

export function pendingWithdrawalMessage(pending: GatePendingWithdrawal) {
  const status = pending.status === 11 ? 'confirming' : pending.status === 10 ? 'pending' : 'awaiting status';
  const details = [pending.amount, pending.asset, pending.network].filter(Boolean).join(' ');
  return `Withdrawal ${status}. Event ${pending.event_id}${details ? ` · ${details}` : ''}`;
}

export async function waitForGateApproval(rpcUrl: string, hash: string) {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getTransactionReceipt', params: [hash] }),
    });
    if (response.ok) {
      const receipt = await response.json() as { result?: { status?: string } };
      if (receipt.result?.status === '0x1') return;
      if (receipt.result?.status === '0x0') throw new Error('Token approval reverted.');
    }
    await new Promise((resolve) => setTimeout(resolve, 2400));
  }
  throw new Error('Token approval is pending. Check the approval transaction before retrying.');
}

export function withdrawalDetails(confirmation: WithdrawConfirmation) {
  const { amount, asset, network, destination, fee, minWithdraw, maxPerWithdrawal, maxPerDay } = confirmation;
  return [
    ['Amount', `${amount} ${asset}`], ['Network', network], ['Destination (bound wallet)', destination],
    ['Fee', fee], ['Minimum', minWithdraw], ['Maximum per withdrawal', maxPerWithdrawal], ['Daily limit', maxPerDay],
  ].map(([label, value]) => [label, value ?? 'Unavailable'] as const);
}

export function gateAttemptKey() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

export function reviewGateDeposit(details: PreparedDeposit) {
  return { details, approvalKey: gateAttemptKey(), resetKey: gateAttemptKey(), depositKey: gateAttemptKey() };
}

export async function sendGateDeposit(wallet: GateWalletSigner, review: ReturnType<typeof reviewGateDeposit>) {
  const { details: deposit, approvalKey, resetKey, depositKey } = review;
  assertGateWallet(wallet, deposit.walletAddress);
  const [approval, transaction] = deposit.transactions;
  if (!approval || !transaction || !deposit.rpcUrl) throw new Error('Gate deposit data is incomplete.');
  const rpcUrl = deposit.rpcUrl;
  async function readAllowance() {
    const { to, data } = deposit.allowanceCall;
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to, data }, 'latest'] }),
    });
    const body: { result?: string } = response.ok ? await response.json() : {};
    const result = body.result;
    if (typeof result !== 'string' || !/^0x[0-9a-f]{64}$/i.test(result)) throw new Error('Could not read token allowance.');
    return BigInt(result);
  }
  const required = BigInt(deposit.amountUnits);
  const allowance = await readAllowance();
  if (allowance < required) {
    if (allowance > BigInt(0)) {
      const reset = { ...approval, data: `${approval.data.slice(0, -64)}${'0'.repeat(64)}` };
      await waitForGateApproval(rpcUrl, await wallet.sendTransaction(deposit, reset, resetKey));
    }
    await waitForGateApproval(rpcUrl, await wallet.sendTransaction(deposit, approval, approvalKey));
    if (await readAllowance() < required) throw new Error('Token allowance is too low after approval.');
  }
  return wallet.sendTransaction(deposit, transaction, depositKey);
}
