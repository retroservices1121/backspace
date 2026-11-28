import type { Eip712TypedData } from './server/evm';
import type {
  DepositInstructions, FundingNetwork, FundingNetworkChoice, PreparedDeposit,
  PreparedEvmTransaction, WithdrawConfirmation,
} from './server/funding';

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

export type GateWithdrawPreview = { confirmation: WithdrawConfirmation; previewToken: string; expiresAt: number };

export async function signGateWithdrawal(api: GateApi, wallet: GateWalletSigner, { confirmation, previewToken }: GateWithdrawPreview) {
  assertGateWallet(wallet, confirmation.destination);
  const input = { confirmation, previewToken, confirm: true as const };
  const { typedData, timestamp } = await api<{ typedData: Eip712TypedData; timestamp: number }>('/funding/withdraw/sign_data', input);
  const signature = await wallet.signTypedData(typedData);
  return { ...input, timestamp, signature };
}

export type GateWithdrawalAttempt = {
  input: Awaited<ReturnType<typeof signGateWithdrawal>>;
  key: string;
  expiresAt: number;
  eventId?: string;
};

export type GatePendingWithdrawal = { event_id: string; status: number; amount?: string; asset?: string; network?: string };

export type GateWithdrawalStorage = {
  get: () => Promise<string | null>;
  set: (value: string) => Promise<void>;
  remove: () => Promise<void>;
};

export async function reconcileGateWithdrawal(api: GateApi, storage: GateWithdrawalStorage) {
  const stored = await storage.get();
  let attempt = stored ? JSON.parse(stored) as GateWithdrawalAttempt : null;
  if (attempt?.eventId) {
    const { status } = await api<{ status: number }>(`/funding/withdraw/status?event_id=${encodeURIComponent(attempt.eventId)}`);
    if (status === 20 || status === 30) {
      await storage.remove();
      attempt = null;
    } else {
      return { attempt, pending: { event_id: attempt.eventId, status } as GatePendingWithdrawal };
    }
  }
  const { pending } = await api<{ pending: GatePendingWithdrawal | null }>('/funding/withdraw/pending');
  return { attempt, pending };
}

export async function renewGateWithdrawal(api: GateApi, attempt: GateWithdrawalAttempt, now = Date.now()): Promise<GateWithdrawalAttempt> {
  if (attempt.expiresAt > now) return attempt;
  const { confirmation } = attempt.input;
  const preview = await api<GateWithdrawPreview>('/funding/withdraw/preview', {
    amount: confirmation.amount, network: confirmation.network,
  });
  const fields = Object.keys(preview.confirmation) as Array<keyof WithdrawConfirmation>;
  if (fields.some((field) => confirmation[field] !== preview.confirmation[field])) {
    throw new Error('Withdrawal terms changed while the signed attempt was unresolved.');
  }
  return {
    ...attempt,
    expiresAt: preview.expiresAt,
    input: { ...attempt.input, previewToken: preview.previewToken },
  };
}

export async function submitGateWithdrawal(api: GateApi, storage: GateWithdrawalStorage, attempt: GateWithdrawalAttempt, firstSubmit = false) {
  // Persist before sending so a lost response can only replay this signed attempt.
  await storage.set(JSON.stringify(attempt));
  let result: { event_id?: string; success: boolean };
  try {
    result = await api('/funding/withdraw/submit', attempt.input, attempt.key);
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    // These errors occur before sending to Gate. A replay's earlier outcome may still be unknown.
    if (firstSubmit && code && [
      'confirmation_changed', 'invalid_withdraw_preview', 'invalid_withdrawal', 'invalid_network',
      'withdraw_disabled', 'invalid_amount', 'below_minimum', 'above_limit', 'above_daily_limit',
      'destination_not_bound_wallet',
    ].includes(code)) {
      await storage.remove();
    }
    throw error;
  }
  if (result.event_id) await storage.set(JSON.stringify({ ...attempt, eventId: result.event_id }));
  if (!result.success || !result.event_id) {
    throw new Error('Gate did not confirm acceptance. Check the status before retrying this withdrawal.');
  }
  return result.event_id;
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
