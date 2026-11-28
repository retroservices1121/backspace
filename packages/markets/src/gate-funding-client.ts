import type { Eip712TypedData } from './server/evm';
import type {
  DepositInstructions, FundingNetwork, FundingNetworkChoice, PreparedDeposit,
  PreparedEvmTransaction, WithdrawConfirmation,
} from './server/funding';

export type { PreparedDeposit, PreparedEvmTransaction, WithdrawConfirmation };

export type GateApi = <T>(path: string, body?: unknown, idempotencyKey?: string) => Promise<T>;
export type GateTradingAccount = { configured: boolean; registered: boolean; address: string | null };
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

export async function signGateWithdrawal(api: GateApi, wallet: GateWalletSigner, confirmation: WithdrawConfirmation) {
  assertGateWallet(wallet, confirmation.destination);
  const input = { confirmation, confirm: true as const };
  const { typedData, timestamp } = await api<{ typedData: Eip712TypedData; timestamp: number }>('/funding/withdraw/sign_data', input);
  const signature = await wallet.signTypedData(typedData);
  return { ...input, timestamp, signature };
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
  return { details, approvalKey: gateAttemptKey(), depositKey: gateAttemptKey() };
}

export async function sendGateDeposit(wallet: GateWalletSigner, review: ReturnType<typeof reviewGateDeposit>) {
  const { details: deposit, approvalKey, depositKey } = review;
  assertGateWallet(wallet, deposit.walletAddress);
  const [approval, transaction] = deposit.transactions;
  if (!approval || !transaction || !deposit.rpcUrl) throw new Error('Gate deposit data is incomplete.');
  const hash = await wallet.sendTransaction(deposit, approval, approvalKey);
  await waitForGateApproval(deposit.rpcUrl, hash);
  return wallet.sendTransaction(deposit, transaction, depositKey);
}
