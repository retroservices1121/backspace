// Gate DexBuilder funding: network choice, deposit instructions, and
// withdrawal confirmation. Pure functions over Gate's Platform responses so
// they can be unit-tested without the network.
//
// Non-custodial by construction: every transaction or signature this module
// prepares is signed (and, for deposits, broadcast) by the user's own
// embedded wallet on the client. Backspace never moves funds itself, and
// withdrawals can only go to the user's bound wallet (a Gate rule).
//
// Keep TypeScript 4.6 compatible: apps/web compiles this file.

import { createHmac, timingSafeEqual } from 'crypto';
import { type Eip712TypedData, hexToBytes, erc20AllowanceCalldata, erc20ApproveCalldata, normalizeEvmAddress } from './evm';

/** Funding network ids from the DexBuilder OpenAPI `OpenAPIChainId` enum. */
export type GateFundingNetworkId = 'base' | 'bsc' | 'ethereum' | 'solana' | 'arbitrum';

/** EVM networks used for the first release, in fallback order after Base. */
export const PREFERRED_FUNDING_NETWORK: GateFundingNetworkId = 'base';
export const EVM_FUNDING_FALLBACK_ORDER: GateFundingNetworkId[] = ['arbitrum', 'ethereum', 'bsc'];

/** Expected EIP-155 chain ids. A Gate row whose chain_id disagrees is ignored. */
export const EVM_CHAIN_IDS: Record<string, number> = {
  base: 8453,
  arbitrum: 42161,
  ethereum: 1,
  bsc: 56,
};

/**
 * CDP embedded-wallet `sendEvmTransaction` network names. BSC is not a CDP
 * send network, so a BSC deposit cannot be broadcast from the embedded
 * wallet in this release; it is still listed (flagged) when it is the only
 * enabled EVM network.
 */
export const CDP_SEND_NETWORK: Record<string, 'base' | 'arbitrum' | 'ethereum' | undefined> = {
  base: 'base',
  arbitrum: 'arbitrum',
  ethereum: 'ethereum',
};

/**
 * Public JSON-RPC endpoints the client may use for read-only calls
 * (ERC-20 allowance, receipt polling). No keys, no writes.
 */
export const PUBLIC_RPC_URL: Record<string, string | undefined> = {
  base: 'https://mainnet.base.org',
  arbitrum: 'https://arb1.arbitrum.io/rpc',
  ethereum: 'https://ethereum-rpc.publicnode.com',
  bsc: 'https://bsc-dataseed.bnbchain.org',
};

export const NATIVE_GAS_SYMBOL: Record<string, string> = {
  base: 'ETH',
  arbitrum: 'ETH',
  ethereum: 'ETH',
  bsc: 'BNB',
};

/** GET /api/v4/dexbuilder/networks row (raw, untrusted). */
export type GateNetworkRow = {
  asset?: unknown;
  network?: unknown;
  chain_id?: unknown;
  vm?: unknown;
  token_address?: unknown;
  vault_address?: unknown;
  decimals?: unknown;
  deposit_enabled?: unknown;
  withdraw_enabled?: unknown;
  min_deposit?: unknown;
  min_withdraw?: unknown;
};

export type FundingNetwork = {
  asset: string;
  network: GateFundingNetworkId;
  chainId: number;
  tokenAddress: string;
  vaultAddress: string;
  decimals: number;
  depositEnabled: boolean;
  withdrawEnabled: boolean;
  minDeposit: string | null;
  minWithdraw: string | null;
  /** CDP embedded wallet can sign and broadcast on this network. */
  walletBroadcastSupported: boolean;
  nativeGasSymbol: string;
};

export type FundingAction = 'deposit' | 'withdraw';

export type FundingNetworkChoice = {
  action: FundingAction;
  requested: GateFundingNetworkId;
  /** The chosen network, or null when no in-app network supports this action. */
  network: FundingNetwork | null;
  /** True when `requested` was not listed or not enabled for this action. */
  fallback: boolean;
  /** Present when Base was requested but not available; never a made-up address. */
  baseUnavailable: null | {
    reason: 'not_listed' | 'disabled';
    chosen: GateFundingNetworkId | null;
  };
};

const DECIMAL = /^\d+(\.\d+)?$/;

/** Normalize Gate's /networks rows to EVM funding networks. Solana and malformed rows are dropped. */
export function normalizeFundingNetworks(rows: unknown, asset = 'USDT'): FundingNetwork[] {
  if (!Array.isArray(rows)) return [];
  const out: FundingNetwork[] = [];
  for (const raw of rows as GateNetworkRow[]) {
    if (!raw || typeof raw !== 'object') continue;
    const network = typeof raw.network === 'string' ? raw.network.trim().toLowerCase() : '';
    const expectedChainId = EVM_CHAIN_IDS[network];
    if (!expectedChainId) continue; // solana or unknown: not part of the EVM funding path
    if (raw.vm !== undefined && raw.vm !== 'evm') continue;
    const rowAsset = typeof raw.asset === 'string' ? raw.asset.trim().toUpperCase() : '';
    if (rowAsset && rowAsset !== asset.toUpperCase()) continue;
    const chainId = Number(typeof raw.chain_id === 'string' || typeof raw.chain_id === 'number' ? raw.chain_id : NaN);
    if (chainId !== expectedChainId) continue;
    const tokenAddress = normalizeEvmAddress(raw.token_address);
    const vaultAddress = normalizeEvmAddress(raw.vault_address);
    const decimals = typeof raw.decimals === 'number' && Number.isInteger(raw.decimals) && raw.decimals >= 0 && raw.decimals <= 36 ? raw.decimals : null;
    if (!tokenAddress || !vaultAddress || decimals === null) continue;
    out.push({
      asset: rowAsset || asset.toUpperCase(),
      network: network as GateFundingNetworkId,
      chainId,
      tokenAddress,
      vaultAddress,
      decimals,
      depositEnabled: raw.deposit_enabled === true,
      withdrawEnabled: raw.withdraw_enabled === true,
      minDeposit: typeof raw.min_deposit === 'string' && DECIMAL.test(raw.min_deposit) ? raw.min_deposit : null,
      minWithdraw: typeof raw.min_withdraw === 'string' && DECIMAL.test(raw.min_withdraw) ? raw.min_withdraw : null,
      walletBroadcastSupported: Boolean(CDP_SEND_NETWORK[network]),
      nativeGasSymbol: NATIVE_GAS_SYMBOL[network] || 'ETH',
    });
  }
  return out;
}

function enabledFor(network: FundingNetwork, action: FundingAction): boolean {
  return action === 'deposit' ? network.depositEnabled && network.walletBroadcastSupported : network.withdrawEnabled;
}

/**
 * Pick the funding network for an action.
 *   1. `requested` (default Base) when Gate lists it with the action enabled.
 *   2. Otherwise the first enabled of arbitrum and ethereum, then BSC for withdrawals.
 * Never invents a network that /networks did not return.
 */
export function selectFundingNetwork(
  networks: FundingNetwork[],
  action: FundingAction,
  requested: GateFundingNetworkId = PREFERRED_FUNDING_NETWORK,
): FundingNetworkChoice {
  const byId = (id: GateFundingNetworkId) => networks.find((network) => network.network === id);
  const wanted = byId(requested);
  if (wanted && enabledFor(wanted, action)) {
    return { action, requested, network: wanted, fallback: false, baseUnavailable: null };
  }
  const order = [PREFERRED_FUNDING_NETWORK, ...EVM_FUNDING_FALLBACK_ORDER].filter((id) => id !== requested);
  let chosen: FundingNetwork | null = null;
  for (const id of order) {
    const candidate = byId(id);
    if (candidate && enabledFor(candidate, action)) { chosen = candidate; break; }
  }
  const base = byId('base');
  const baseUnavailable = requested === 'base'
    ? { reason: base ? 'disabled' as const : 'not_listed' as const, chosen: chosen ? chosen.network : null }
    : null;
  return { action, requested, network: chosen, fallback: true, baseUnavailable };
}

export function parseFundingNetworkId(raw: unknown): GateFundingNetworkId | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === 'base' || value === 'arbitrum' || value === 'ethereum' || value === 'bsc' ? value : null;
}

// ---------------------------------------------------------------------------
// Decimal math (exact, BigInt-based; never floats for money)
// ---------------------------------------------------------------------------

/** Positive decimal string with at most `maxDecimals` fractional digits, or null. */
export function parseAmount(raw: unknown, maxDecimals: number): string | null {
  const text = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  if (!DECIMAL.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > maxDecimals) return null;
  const normalizedWhole = (whole || '0').replace(/^0+(?=\d)/, '');
  const normalizedFraction = fraction.replace(/0+$/, '');
  const normalized = normalizedFraction ? `${normalizedWhole}.${normalizedFraction}` : normalizedWhole;
  return toUnits(normalized, maxDecimals) > BigInt(0) ? normalized : null;
}

/** Decimal string → integer units with `decimals` places. Extra digits round up. */
export function toUnits(amount: string, decimals: number, round: 'up' | 'exact' = 'exact'): bigint {
  if (!DECIMAL.test(amount)) throw new Error('Not a decimal string.');
  const [whole, fraction = ''] = amount.split('.');
  const kept = fraction.slice(0, decimals).padEnd(decimals, '0');
  const dropped = fraction.slice(decimals);
  if (dropped && /[1-9]/.test(dropped) && round === 'exact') throw new Error('Too many decimal places.');
  let units = BigInt(`${whole || '0'}${kept}` || '0');
  if (dropped && /[1-9]/.test(dropped)) units += BigInt(1);
  return units;
}

export function compareAmounts(a: string, b: string): number {
  const places = Math.max((a.split('.')[1] || '').length, (b.split('.')[1] || '').length);
  const x = toUnits(a, places);
  const y = toUnits(b, places);
  return x === y ? 0 : x > y ? 1 : -1;
}

/**
 * deposit/fee `lz_fee` (USDT decimal) → int64 with six decimals for
 * deposit/sign_data, e.g. "0.5" → 500000. Rounds sub-micro dust up so the
 * fee is never underpaid.
 */
export function lzFeeToMicros(lzFee: unknown): number {
  if (lzFee === undefined || lzFee === null || lzFee === '') return 0;
  const text = typeof lzFee === 'number' && Number.isFinite(lzFee) && lzFee >= 0 ? String(lzFee) : lzFee;
  if (typeof text !== 'string' || !DECIMAL.test(text)) throw new Error('lz_fee is not a decimal string.');
  const micros = toUnits(text, 6, 'up');
  if (micros > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('lz_fee is out of range.');
  return Number(micros);
}

/** native_fee from deposit/fee (integer smallest unit) as a non-negative integer string. */
export function nativeFeeWei(raw: unknown): string {
  if (raw === undefined || raw === null || raw === '') return '0';
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw >= 0) return String(raw);
  if (typeof raw === 'string' && /^\d+$/.test(raw)) return raw.replace(/^0+(?=\d)/, '');
  throw new Error('native_fee is not a non-negative integer.');
}

// ---------------------------------------------------------------------------
// Fees (GET /dexbuilder/fee)
// ---------------------------------------------------------------------------

export type NetworkFees = { depositFee: string | null; withdrawFee: string | null };

export function feesForNetwork(feeResponse: unknown, network: GateFundingNetworkId): NetworkFees {
  const list = feeResponse && typeof feeResponse === 'object' && Array.isArray((feeResponse as { list?: unknown }).list)
    ? (feeResponse as { list: Array<Record<string, unknown>> }).list
    : [];
  const row = list.find((item) => item && typeof item.network === 'string' && item.network.toLowerCase() === network);
  const pick = (value: unknown) => (typeof value === 'string' && DECIMAL.test(value) ? value : null);
  return { depositFee: row ? pick(row.deposit_fee) : null, withdrawFee: row ? pick(row.withdraw_fee) : null };
}

// ---------------------------------------------------------------------------
// Deposits
// ---------------------------------------------------------------------------

export type DepositInstructions = {
  asset: string;
  network: GateFundingNetworkId;
  chainId: number;
  tokenAddress: string;
  decimals: number;
  vaultAddress: string;
  walletAddress: string;
  minDeposit: string | null;
  depositFee: string | null;
  walletBroadcastSupported: boolean;
  nativeGasSymbol: string;
  warnings: string[];
};

export function depositInstructions(network: FundingNetwork, walletAddress: string, fees: NetworkFees): DepositInstructions {
  const chainName = network.network === 'bsc' ? 'BNB Smart Chain' : network.network[0]!.toUpperCase() + network.network.slice(1);
  const warnings = [
    `Send only ${network.asset} on ${chainName} (chain id ${network.chainId}) to your trading wallet. Other assets or networks can be lost.`,
    `Your trading wallet needs a little ${network.nativeGasSymbol} on ${chainName} to pay network gas.`,
    'Depositing to Gate is a transaction you approve and send from your own wallet. Backspace never moves your funds.',
    `Do not send tokens directly to the Gate Vault contract address. Use the in-app deposit so the Vault credits your account.`,
  ];
  if (!network.walletBroadcastSupported) {
    warnings.push(`Your Backspace wallet cannot send transactions on ${chainName} yet. Deposits on this network are not available in the app.`);
  }
  return {
    asset: network.asset,
    network: network.network,
    chainId: network.chainId,
    tokenAddress: network.tokenAddress,
    decimals: network.decimals,
    vaultAddress: network.vaultAddress,
    walletAddress,
    minDeposit: network.minDeposit,
    depositFee: fees.depositFee,
    walletBroadcastSupported: network.walletBroadcastSupported,
    nativeGasSymbol: network.nativeGasSymbol,
    warnings,
  };
}

/** POST deposit/fee response (raw). */
export type GateDepositFee = { deposit_fee?: unknown; lz_fee?: unknown; native_fee?: unknown; fee_source?: unknown };
/** POST deposit/sign_data response (raw). */
export type GateDepositSignData = { contract_address?: unknown; data?: unknown; token_amount?: unknown };

export type PreparedEvmTransaction = {
  kind: 'approve' | 'deposit';
  chainId: number;
  to: string;
  data: string;
  /** Wei as a decimal string. */
  value: string;
};

export type PreparedDeposit = {
  network: GateFundingNetworkId;
  chainId: number;
  cdpNetwork: 'base' | 'arbitrum' | 'ethereum';
  rpcUrl: string | null;
  asset: string;
  amount: string;
  amountUnits: string;
  tokenAddress: string;
  walletAddress: string;
  fees: { depositFee: string | null; lzFee: string | null; nativeFeeWei: string; quote: 'live' | 'fallback' | 'unknown' };
  /** eth_call the client may run to skip an unneeded approval. */
  allowanceCall: { to: string; data: string; spender: string };
  /** Send in order. The approval may be skipped when allowance already covers amountUnits. */
  transactions: PreparedEvmTransaction[];
  contractMatchesVault: boolean;
  nativeGasSymbol: string;
};

/**
 * Build the deposit-fee request body (field order fixed so the signed bytes
 * are stable).
 */
export function depositFeeBody(network: FundingNetwork, walletAddress: string, amount: string) {
  return {
    address: walletAddress,
    chain: network.network,
    token_address: network.tokenAddress,
    token_amount: amount,
    token_symbol: network.asset,
  };
}

export function depositSignDataBody(network: FundingNetwork, walletAddress: string, amount: string, fee: GateDepositFee) {
  return {
    address: walletAddress,
    chain: network.network,
    token_address: network.tokenAddress,
    token_amount: amount,
    token_symbol: network.asset,
    native_fee: Number(nativeFeeWei(fee.native_fee)),
    lz_fee: lzFeeToMicros(fee.lz_fee),
  };
}

/**
 * Combine Gate's deposit/fee and deposit/sign_data into the transactions the
 * user's wallet signs and broadcasts: an exact-amount ERC-20 approval of the
 * Vault contract, then the Vault deposit with Gate's calldata and
 * `value = native_fee`. Throws if Gate's sign data is malformed.
 */
export function prepareDeposit(
  network: FundingNetwork,
  walletAddress: string,
  amount: string,
  fee: GateDepositFee,
  signData: GateDepositSignData,
): PreparedDeposit {
  const cdpNetwork = CDP_SEND_NETWORK[network.network];
  if (!cdpNetwork) throw new Error('This network is not supported by the embedded wallet.');
  const contract = normalizeEvmAddress(signData.contract_address);
  const data = typeof signData.data === 'string' && /^0x([0-9a-fA-F]{2})+$/.test(signData.data) ? signData.data.toLowerCase() : null;
  if (!contract || !data) throw new Error('Gate deposit signing data is malformed.');
  const units = toUnits(amount, network.decimals);
  const value = nativeFeeWei(fee.native_fee);
  const lzFee = typeof fee.lz_fee === 'string' && DECIMAL.test(fee.lz_fee) ? fee.lz_fee : null;
  const depositFee = typeof fee.deposit_fee === 'string' && DECIMAL.test(fee.deposit_fee) ? fee.deposit_fee : null;
  return {
    network: network.network,
    chainId: network.chainId,
    cdpNetwork,
    rpcUrl: PUBLIC_RPC_URL[network.network] || null,
    asset: network.asset,
    amount,
    amountUnits: units.toString(),
    tokenAddress: network.tokenAddress,
    walletAddress,
    fees: { depositFee, lzFee, nativeFeeWei: value, quote: fee.fee_source === 0 ? 'live' : fee.fee_source === 1 ? 'fallback' : 'unknown' },
    allowanceCall: { to: network.tokenAddress, data: erc20AllowanceCalldata(walletAddress, contract), spender: contract },
    transactions: [
      { kind: 'approve', chainId: network.chainId, to: network.tokenAddress, data: erc20ApproveCalldata(contract, units), value: '0' },
      { kind: 'deposit', chainId: network.chainId, to: contract, data, value },
    ],
    contractMatchesVault: contract === network.vaultAddress,
    nativeGasSymbol: network.nativeGasSymbol,
  };
}

export const DEPOSIT_STATUS: Record<number, 'not_found' | 'confirming' | 'successful' | 'failed'> = {
  0: 'not_found', 10: 'confirming', 20: 'successful', 30: 'failed',
};
export const WITHDRAW_STATUS: Record<number, 'not_found' | 'pending' | 'confirming' | 'successful' | 'failed'> = {
  0: 'not_found', 10: 'pending', 11: 'confirming', 20: 'successful', 30: 'failed',
};

export function isTxHash(raw: unknown): raw is string {
  return typeof raw === 'string' && /^0x[0-9a-fA-F]{64}$/.test(raw);
}

// ---------------------------------------------------------------------------
// Withdrawals
// ---------------------------------------------------------------------------

/** GET withdraw_limit response (raw). */
export type GateWithdrawLimit = { once?: unknown; day?: unknown; min_withdraw?: unknown };

export type WithdrawConfirmation = {
  asset: string;
  network: GateFundingNetworkId;
  chainId: number;
  tokenAddress: string;
  amount: string;
  /** Always the bound signing wallet. Gate does not allow third-party destinations. */
  destination: string;
  fee: string | null;
  minWithdraw: string | null;
  maxPerWithdrawal: string | null;
  maxPerDay: string | null;
};

export type WithdrawCheck = { ok: true; confirmation: WithdrawConfirmation } | { ok: false; code: string; error: string };

function decimalOrNull(value: unknown): string | null {
  return typeof value === 'string' && DECIMAL.test(value) ? value : null;
}

/**
 * Build the confirmation the user must review and echo back. Validates the
 * amount against the network minimum and Gate's per-withdrawal limit. The
 * daily limit is shown but Gate enforces the cumulative total.
 */
export function buildWithdrawConfirmation(
  network: FundingNetwork,
  walletAddress: string,
  rawAmount: unknown,
  limits: GateWithdrawLimit | null,
  fees: NetworkFees,
): WithdrawCheck {
  if (!network.withdrawEnabled) return { ok: false, code: 'withdraw_disabled', error: 'Withdrawals are not enabled on this network.' };
  const destination = normalizeEvmAddress(walletAddress);
  if (!destination) return { ok: false, code: 'gate_registration_required', error: 'Register your trading wallet first.' };
  const amount = parseAmount(rawAmount, Math.min(network.decimals, 6));
  if (!amount) return { ok: false, code: 'invalid_amount', error: 'Enter a positive amount with at most 6 decimals.' };
  const minWithdraw = decimalOrNull(limits && limits.min_withdraw) || network.minWithdraw;
  const maxPerWithdrawal = decimalOrNull(limits && limits.once);
  const maxPerDay = decimalOrNull(limits && limits.day);
  if (minWithdraw && compareAmounts(amount, minWithdraw) < 0) {
    return { ok: false, code: 'below_minimum', error: `The minimum withdrawal is ${minWithdraw} ${network.asset}.` };
  }
  if (maxPerWithdrawal && compareAmounts(amount, maxPerWithdrawal) > 0) {
    return { ok: false, code: 'above_limit', error: `The maximum per withdrawal is ${maxPerWithdrawal} ${network.asset}.` };
  }
  if (maxPerDay && compareAmounts(amount, maxPerDay) > 0) {
    return { ok: false, code: 'above_daily_limit', error: `The daily withdrawal limit is ${maxPerDay} ${network.asset}.` };
  }
  return {
    ok: true,
    confirmation: {
      asset: network.asset,
      network: network.network,
      chainId: network.chainId,
      tokenAddress: network.tokenAddress,
      amount,
      destination,
      fee: fees.withdrawFee,
      minWithdraw,
      maxPerWithdrawal,
      maxPerDay,
    },
  };
}

const ECHOED_FIELDS: Array<keyof WithdrawConfirmation> = ['asset', 'network', 'chainId', 'tokenAddress', 'amount', 'destination', 'fee', 'minWithdraw', 'maxPerWithdrawal', 'maxPerDay'];

/**
 * Check the client's echoed confirmation against a freshly built one. The
 * client must send `confirm: true` and the exact fields it showed the user;
 * any drift (fee change, different amount, a destination that is not the
 * bound wallet) is rejected so the user re-reviews.
 */
export function checkWithdrawEcho(input: unknown, expected: WithdrawConfirmation): { ok: true } | { ok: false; code: string; error: string } {
  const body = (input && typeof input === 'object' ? input : {}) as { confirm?: unknown; confirmation?: unknown };
  if (body.confirm !== true) return { ok: false, code: 'confirmation_required', error: 'Confirm the withdrawal details first.' };
  const echoed = (body.confirmation && typeof body.confirmation === 'object' ? body.confirmation : {}) as Record<string, unknown>;
  const destination = normalizeEvmAddress(echoed.destination);
  if (destination !== expected.destination) {
    return { ok: false, code: 'destination_not_bound_wallet', error: 'Withdrawals can only go to your own trading wallet.' };
  }
  for (const field of ECHOED_FIELDS) {
    const left = field === 'destination' ? destination : field === 'tokenAddress' ? normalizeEvmAddress(echoed[field]) : echoed[field];
    const right = expected[field];
    if (field === 'amount' && typeof left === 'string' && typeof right === 'string' && DECIMAL.test(left) && compareAmounts(left, right) === 0) continue;
    if (left !== right) {
      return { ok: false, code: 'confirmation_changed', error: 'Withdrawal details changed. Review them again before confirming.' };
    }
  }
  return { ok: true };
}

const WITHDRAW_PREVIEW_TTL_MS = 10 * 60 * 1000;

function previewMac(secret: string, authId: string, confirmation: WithdrawConfirmation, expiresAt: number) {
  return createHmac('sha256', secret).update(JSON.stringify([
    'gate-withdraw-preview-v1', authId, expiresAt, ECHOED_FIELDS.map((field) => confirmation[field]),
  ])).digest();
}

export function issueWithdrawPreview(secret: string, authId: string, confirmation: WithdrawConfirmation, now = Date.now()) {
  const expiresAt = now + WITHDRAW_PREVIEW_TTL_MS;
  return { confirmation, expiresAt, previewToken: `${expiresAt}.${previewMac(secret, authId, confirmation, expiresAt).toString('hex')}` };
}

function parseToken(token: unknown): { expiresAt: number; mac: Uint8Array } | null {
  if (typeof token !== 'string' || !/^\d{1,16}\.[a-f0-9]{64}$/.test(token)) return null;
  const [expiry, mac] = token.split('.');
  const expiresAt = Number(expiry);
  if (!mac || !Number.isSafeInteger(expiresAt)) return null;
  return { expiresAt, mac: hexToBytes(`0x${mac}`) };
}

/**
 * Expiry of an authentic preview token for these terms, or null. Does not
 * check the clock: submit uses this to confirm the token that was valid when
 * the attempt was signed.
 */
export function withdrawPreviewExpiry(secret: string, authId: string, confirmation: WithdrawConfirmation, token: unknown): number | null {
  const parsed = parseToken(token);
  if (!parsed) return null;
  return timingSafeEqual(Uint8Array.from(previewMac(secret, authId, confirmation, parsed.expiresAt)), parsed.mac) ? parsed.expiresAt : null;
}

export function verifyWithdrawPreview(secret: string, authId: string, confirmation: WithdrawConfirmation, token: unknown, now = Date.now()) {
  const expiresAt = withdrawPreviewExpiry(secret, authId, confirmation, token);
  return expiresAt !== null && expiresAt > now;
}

/** How long a validated sign_data payload may be submitted (and replayed) after it is issued. */
export const WITHDRAW_SIGN_TTL_MS = 15 * 60 * 1000;

/** What a sign binding authenticates: the attempt, reviewed terms, Gate's timestamp and the EIP-712 digest. */
export type WithdrawSignBinding = {
  attemptId: string;
  confirmation: WithdrawConfirmation;
  timestamp: number;
  /** 0x-prefixed EIP-712 digest of the validated TypedData. */
  typedDataHash: string;
  expiresAt: number;
};

function signBindingMac(secret: string, authId: string, binding: WithdrawSignBinding) {
  return createHmac('sha256', secret).update(JSON.stringify([
    'gate-withdraw-sign-v1', authId, binding.attemptId, binding.expiresAt, binding.timestamp,
    binding.typedDataHash.toLowerCase(), ECHOED_FIELDS.map((field) => binding.confirmation[field]),
  ])).digest();
}

/**
 * Server-issued proof that this user's withdraw/sign_data response was
 * decoded and matched to the reviewed terms. Keyed with a server-only
 * secret used as a local MAC key; never sent to Gate.
 */
export function issueWithdrawSignToken(secret: string, authId: string, binding: WithdrawSignBinding): string {
  return `${binding.expiresAt}.${signBindingMac(secret, authId, binding).toString('hex')}`;
}

export function verifyWithdrawSignToken(secret: string, authId: string, binding: WithdrawSignBinding, token: unknown, now = Date.now()): boolean {
  const parsed = parseToken(token);
  return Boolean(parsed && parsed.expiresAt === binding.expiresAt && parsed.expiresAt > now
    && timingSafeEqual(Uint8Array.from(signBindingMac(secret, authId, binding)), parsed.mac));
}

function matchesUint(value: unknown, expected: bigint): boolean {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 && BigInt(value) === expected;
  return typeof value === 'string' && /^(?:[0-9]+|0x[0-9a-f]+)$/i.test(value) && BigInt(value) === expected;
}

/**
 * Gate documents the request terms and the EIP-712 encoding, but does not
 * publish the inner type layout. Require recognizable, declared signed fields
 * for each reviewed term. An unsupported layout must fail before signing.
 */
export function matchesWithdrawTypedData(data: Eip712TypedData, confirmation: WithdrawConfirmation, network: FundingNetwork): boolean {
  if (data.primaryType === 'EIP712Domain') return false;
  const fields = data.types[data.primaryType] || [];
  if (fields.some((field) => !field || typeof field.name !== 'string' || typeof field.type !== 'string')) return false;
  if (new Set(fields.map((field) => field.name)).size !== fields.length) return false;
  const pick = (names: string[]) => fields.filter(({ name }) => names.includes(name.replace(/_/g, '').toLowerCase()));
  const matchesAddress = (field: { name: string; type: string }, address: string) =>
    (field.type === 'address' || field.type === 'string') && normalizeEvmAddress(data.message[field.name]) === address;
  const amounts = pick(['amount', 'tokenamount']);
  const tokens = pick(['token', 'tokenaddress']);
  const symbols = pick(['asset', 'symbol', 'tokensymbol']);
  const recipients = pick(['to', 'toaddress', 'destination', 'recipient', 'receiver', 'recipientaddress']);
  const wallets = pick(['address', 'wallet', 'walletaddress']);
  const chains = pick(['chain', 'network', 'chainid']);
  const domainChain = data.domain.chainId;
  const domainFields = data.types.EIP712Domain;
  const signedDomainChain = domainChain !== undefined
    && (!domainFields || domainFields.some((field) => field?.name === 'chainId' && /^uint\d*$/.test(field.type)));
  const chainId = BigInt(confirmation.chainId);

  return amounts.length > 0 && amounts.every(({ name, type }) => {
    const value = data.message[name];
    if (/^uint\d*$/.test(type)) return matchesUint(value, toUnits(confirmation.amount, network.decimals));
    return type === 'string' && typeof value === 'string' && DECIMAL.test(value) && compareAmounts(value, confirmation.amount) === 0;
  }) && tokens.length > 0 && tokens.every((field) => matchesAddress(field, confirmation.tokenAddress))
    && symbols.every(({ name, type }) => type === 'string' && data.message[name] === confirmation.asset)
    && (recipients.length > 0 || wallets.length > 0)
    && [...recipients, ...wallets].every((field) => matchesAddress(field, confirmation.destination))
    && (signedDomainChain || chains.length > 0)
    && (domainChain === undefined || matchesUint(domainChain, chainId))
    && chains.every(({ name, type }) => type === 'string'
      ? data.message[name] === confirmation.network
      : /^uint\d*$/.test(type) && matchesUint(data.message[name], chainId))
    && (data.domain.verifyingContract === undefined || normalizeEvmAddress(data.domain.verifyingContract) === network.vaultAddress);
}

function matchesDecimalField(type: string, value: unknown, expected: string | null, decimals: number): boolean {
  if (expected === null) return false;
  if (/^uint\d*$/.test(type)) {
    let units: bigint;
    try { units = toUnits(expected, decimals); } catch { return false; }
    return matchesUint(value, units);
  }
  return type === 'string' && typeof value === 'string' && DECIMAL.test(value) && compareAmounts(value, expected) === 0;
}

type TypedField = { name: string; type: string; value: unknown; depth: number };

type TypedDataWalk = {
  /** Primitive values, each under its own (innermost) field name. */
  leaves: TypedField[];
  /** Names of fields whose type is a struct or an array. */
  containers: string[];
};

/**
 * Every primitive field of `value` (of struct type `rootType`) at any nesting
 * level, following the same type graph the EIP-712 encoder hashes (structs
 * and arrays of either), plus the names of the struct and array fields on
 * the way. Leaf `depth` is 1 for a direct field of the root struct. Returns
 * null when a value does not fit its declared type.
 */
function walkTypedData(data: Eip712TypedData, rootType: string, rootValue: unknown): TypedDataWalk | null {
  const leaves: TypedField[] = [];
  const containers: string[] = [];
  const walk = (name: string, type: string, value: unknown, depth: number): boolean => {
    if (depth > 16) return false;
    const array = /^(.*)\[(\d*)\]$/.exec(type);
    if (array) {
      containers.push(name);
      return Array.isArray(value) && value.every((item) => walk(name, array[1]!, item, depth));
    }
    const fields = data.types[type];
    if (fields) {
      if (depth > 0) containers.push(name);
      if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
      const record = value as Record<string, unknown>;
      return fields.every((field) => Boolean(field) && typeof field.name === 'string' && typeof field.type === 'string'
        && walk(field.name, field.type, record[field.name], depth + 1));
    }
    leaves.push({ name, type, value, depth });
    return true;
  };
  if (!data.types[rootType] || !walk('', rootType, rootValue, 0)) return null;
  return { leaves, containers };
}

const termKey = (name: string) => name.replace(/_/g, '').toLowerCase();

const FEE_TERMS = ['fee', 'withdrawfee', 'feeamount'];
const MIN_TERMS = ['minwithdraw', 'minamount'];
const ONCE_TERMS = ['maxperwithdrawal', 'once', 'oncelimit', 'maxwithdraw', 'maxamount'];
const DAY_TERMS = ['maxperday', 'day', 'daylimit', 'dailylimit'];
const TIME_TERMS = ['timestamp', 'ts', 'time'];
const RECOGNIZED_TERMS = [...FEE_TERMS, ...MIN_TERMS, ...ONCE_TERMS, ...DAY_TERMS, ...TIME_TERMS];
/** The EIP-712 standard domain fields, each only as a top-level scalar of its canonical type. */
const STANDARD_DOMAIN_TYPES: Record<string, (type: string) => boolean> = {
  name: (type) => type === 'string',
  version: (type) => type === 'string',
  chainId: (type) => /^uint\d*$/.test(type),
  verifyingContract: (type) => type === 'address',
  salt: (type) => type === 'bytes32',
};

/**
 * Whether a declared EIP712Domain's type graph (not just the values it
 * currently holds) is one we can check. Every field at every depth must be
 * a top-level standard domain field with its canonical scalar type (a
 * standard name at any nested depth is rejected), a
 * recognized term scalar, or a non-empty, non-array struct whose fields are
 * recursively recognized term scalars or such structs. Arrays are never
 * allowed, so an empty array or struct cannot hide an unchecked layout.
 */
function supportedDeclaredDomainLayout(data: Eip712TypedData): boolean {
  const supported = (typeName: string, depth: number, path: string[]): boolean => {
    const fields = data.types[typeName];
    if (!Array.isArray(fields) || depth > 16 || path.includes(typeName)) return false;
    if (depth > 0 && fields.length === 0) return false;
    if (new Set(fields.map((field) => field && field.name)).size !== fields.length) return false;
    return fields.every((field) => {
      if (!field || typeof field.name !== 'string' || typeof field.type !== 'string') return false;
      const { name, type } = field;
      if (type.includes('[')) return false;
      if (Object.prototype.hasOwnProperty.call(STANDARD_DOMAIN_TYPES, name)) {
        // A standard name is only ever a top-level canonical scalar; nested
        // (as a struct, array or scalar) it would be hashed unchecked.
        return depth === 0 && !data.types[type] && STANDARD_DOMAIN_TYPES[name]!(type);
      }
      if (data.types[type]) return !RECOGNIZED_TERMS.includes(termKey(name)) && supported(type, depth + 1, [...path, typeName]);
      return RECOGNIZED_TERMS.includes(termKey(name));
    });
  };
  return supported('EIP712Domain', 0, []);
}

/**
 * Gate's typed-data schema is not fully published. When it does carry a fee,
 * a limit or a timestamp, at any nesting level of the signed message or of
 * an explicitly declared (and so hashed) EIP712Domain, each must agree with
 * the reviewed terms and with the timestamp sign_data returned. Absent
 * fields are allowed. Without a declared EIP712Domain only the standard
 * domain fields are hashed, and none of them carry these terms.
 *
 * Shapes that cannot be checked are rejected: a field named as one of these
 * terms must be a scalar (never a struct or array), and a declared domain's
 * type graph may only hold the standard domain fields as top-level scalars
 * of their canonical types, recognized term scalars, and non-empty structs
 * of those terms (never arrays). A declared domain whose values do not fit
 * its types is rejected too. Unknown message fields are allowed: Gate's message
 * layout is unpublished, and the reviewed terms are checked separately.
 */
export function matchesWithdrawTypedDataExtras(
  data: Eip712TypedData,
  confirmation: WithdrawConfirmation,
  network: FundingNetwork,
  timestamp: number,
): boolean {
  const message = walkTypedData(data, data.primaryType, data.message);
  if (!message) return false;
  const leaves = [...message.leaves];
  const containers = [...message.containers];
  if (data.types.EIP712Domain) {
    if (!supportedDeclaredDomainLayout(data)) return false;
    const domain = walkTypedData(data, 'EIP712Domain', data.domain);
    if (!domain) return false;
    leaves.push(...domain.leaves);
    containers.push(...domain.containers);
  }
  // A recognized term wrapped in a struct or array would be hashed under another name.
  if (containers.some((name) => RECOGNIZED_TERMS.includes(termKey(name)))) return false;
  const named = (names: string[]) => leaves.filter(({ name }) => names.includes(termKey(name)));
  const decimalTerms: Array<[string[], string | null]> = [
    [FEE_TERMS, confirmation.fee],
    [MIN_TERMS, confirmation.minWithdraw],
    [ONCE_TERMS, confirmation.maxPerWithdrawal],
    [DAY_TERMS, confirmation.maxPerDay],
  ];
  for (const [names, expected] of decimalTerms) {
    if (!named(names).every(({ type, value }) => matchesDecimalField(type, value, expected, network.decimals))) return false;
  }
  const expectedTimes = [BigInt(timestamp)];
  // Accept the same instant in seconds when sign_data reported milliseconds.
  if (timestamp >= 1e12) expectedTimes.push(BigInt(Math.floor(timestamp / 1000)));
  return named(TIME_TERMS).every(({ type, value }) => {
    if (type === 'string') return typeof value === 'string' && expectedTimes.some((time) => value === time.toString());
    return /^uint\d*$/.test(type) && expectedTimes.some((time) => matchesUint(value, time));
  });
}

export function withdrawSignDataBody(confirmation: WithdrawConfirmation) {
  return {
    chain: confirmation.network,
    token_symbol: confirmation.asset,
    token_address: confirmation.tokenAddress,
    token_amount: confirmation.amount,
    to_address: confirmation.destination,
    address: confirmation.destination,
  };
}

export function withdrawSubmitBody(confirmation: WithdrawConfirmation, signature: { r: string; s: string; v: number }, timestamp: number) {
  return {
    r: signature.r,
    v: signature.v,
    s: signature.s,
    chain: confirmation.network,
    token_address: confirmation.tokenAddress,
    address: confirmation.destination,
    token_amount: confirmation.amount,
    to_address: confirmation.destination,
    timestamp,
    token_symbol: confirmation.asset,
  };
}

/** Idempotency keys we accept from clients: 8–128 chars of [A-Za-z0-9-_]. */
export function isIdempotencyKey(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[A-Za-z0-9_-]{8,128}$/.test(raw);
}
