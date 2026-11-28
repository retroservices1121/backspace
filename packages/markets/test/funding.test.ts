// Funding network choice, deposit preparation and withdrawal confirmation.
// Run with `pnpm --filter @backspace/markets test` (Node >= 18, CommonJS build).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildWithdrawConfirmation,
  checkWithdrawEcho,
  decodeTypedDataHex,
  erc20ApproveCalldata,
  feesForNetwork,
  lzFeeToMicros,
  normalizeFundingNetworks,
  parseAmount,
  prepareDeposit,
  selectFundingNetwork,
  toUnits,
  withdrawSubmitBody,
  type WithdrawConfirmation,
} from '../src/server';

const WALLET = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const VAULT = '0x1111111111111111111111111111111111111111';
const USDT_BASE = '0x2222222222222222222222222222222222222222';
const USDT_ARB = '0x3333333333333333333333333333333333333333';
const USDT_ETH = '0x4444444444444444444444444444444444444444';

const row = (network: string, chainId: string, token: string, overrides: Record<string, unknown> = {}) => ({
  asset: 'USDT', network, chain_id: chainId, vm: 'evm', token_address: token, vault_address: VAULT,
  decimals: 6, deposit_enabled: true, withdraw_enabled: true, min_deposit: '10', min_withdraw: '5', ...overrides,
});

const ALL = [
  row('ethereum', '1', USDT_ETH),
  row('arbitrum', '42161', USDT_ARB),
  row('base', '8453', USDT_BASE),
  { asset: 'USDT', network: 'solana', chain_id: '0', vm: 'solana', token_address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', vault_address: 'So1', decimals: 6, deposit_enabled: true, withdraw_enabled: true },
];

test('prefers Base when Gate lists it with the action enabled', () => {
  const choice = selectFundingNetwork(normalizeFundingNetworks(ALL), 'deposit');
  assert.equal(choice.network && choice.network.network, 'base');
  assert.equal(choice.network && choice.network.chainId, 8453);
  assert.equal(choice.fallback, false);
  assert.equal(choice.baseUnavailable, null);
});

test('falls back to arbitrum, then ethereum, and flags that Base was not listed', () => {
  const noBase = normalizeFundingNetworks(ALL.filter((r) => r.network !== 'base'));
  const choice = selectFundingNetwork(noBase, 'deposit');
  assert.equal(choice.network && choice.network.network, 'arbitrum');
  assert.equal(choice.fallback, true);
  assert.deepEqual(choice.baseUnavailable, { reason: 'not_listed', chosen: 'arbitrum' });

  const onlyEth = normalizeFundingNetworks([row('ethereum', '1', USDT_ETH)]);
  assert.equal(selectFundingNetwork(onlyEth, 'withdraw').network?.network, 'ethereum');
});

test('Base listed but disabled for the action is flagged as disabled, per action', () => {
  const rows = normalizeFundingNetworks([row('base', '8453', USDT_BASE, { deposit_enabled: false }), row('arbitrum', '42161', USDT_ARB)]);
  const deposit = selectFundingNetwork(rows, 'deposit');
  assert.equal(deposit.network?.network, 'arbitrum');
  assert.deepEqual(deposit.baseUnavailable, { reason: 'disabled', chosen: 'arbitrum' });
  const withdraw = selectFundingNetwork(rows, 'withdraw');
  assert.equal(withdraw.network?.network, 'base');
  assert.equal(withdraw.baseUnavailable, null);
});

test('never uses Solana and never invents a network', () => {
  const solanaOnly = normalizeFundingNetworks(ALL.filter((r) => r.network === 'solana'));
  assert.equal(solanaOnly.length, 0);
  const choice = selectFundingNetwork(solanaOnly, 'deposit');
  assert.equal(choice.network, null);
  assert.deepEqual(choice.baseUnavailable, { reason: 'not_listed', chosen: null });
});

test('bsc is used only when nothing else is enabled, and is flagged as not broadcastable from the embedded wallet', () => {
  const rows = normalizeFundingNetworks([row('bsc', '56', USDT_ETH), row('arbitrum', '42161', USDT_ARB, { deposit_enabled: false })]);
  const choice = selectFundingNetwork(rows, 'deposit');
  assert.equal(choice.network?.network, 'bsc');
  assert.equal(choice.network?.walletBroadcastSupported, false);
  assert.equal(choice.network?.nativeGasSymbol, 'BNB');
});

test('rows with a mismatched chain id or malformed addresses are ignored', () => {
  const rows = normalizeFundingNetworks([
    row('base', '1', USDT_BASE),
    row('arbitrum', '42161', 'not-an-address'),
    row('ethereum', '1', USDT_ETH, { vault_address: '' }),
  ]);
  assert.equal(rows.length, 0);
});

test('lz_fee converts to six-decimal integers and rounds dust up', () => {
  assert.equal(lzFeeToMicros('0.5'), 500000);
  assert.equal(lzFeeToMicros('1'), 1000000);
  assert.equal(lzFeeToMicros('0.0000001'), 1);
  assert.equal(lzFeeToMicros(undefined), 0);
  assert.throws(() => lzFeeToMicros('-1'));
});

test('amounts are exact decimal strings', () => {
  assert.equal(parseAmount('010.500', 6), '10.5');
  assert.equal(parseAmount('0', 6), null);
  assert.equal(parseAmount('1.1234567', 6), null);
  assert.equal(parseAmount('1e3', 6), null);
  assert.equal(toUnits('12.34', 6).toString(), '12340000');
});

test('prepareDeposit builds an exact approval then the Vault call with value = native_fee', () => {
  const base = normalizeFundingNetworks(ALL).find((n) => n.network === 'base');
  assert.ok(base);
  const prepared = prepareDeposit(base, WALLET, '25', { deposit_fee: '0', lz_fee: '0.5', native_fee: 12345, fee_source: 0 }, {
    contract_address: VAULT, data: '0xabcdef',
  });
  assert.equal(prepared.cdpNetwork, 'base');
  assert.equal(prepared.amountUnits, '25000000');
  assert.equal(prepared.transactions.length, 2);
  const [approve, deposit] = prepared.transactions;
  assert.equal(approve?.kind, 'approve');
  assert.equal(approve?.to, USDT_BASE);
  assert.equal(approve?.data, erc20ApproveCalldata(VAULT, BigInt(25000000)));
  assert.equal(approve?.value, '0');
  assert.equal(deposit?.kind, 'deposit');
  assert.equal(deposit?.to, VAULT);
  assert.equal(deposit?.data, '0xabcdef');
  assert.equal(deposit?.value, '12345');
  assert.equal(prepared.contractMatchesVault, true);
  assert.equal(prepared.fees.quote, 'live');
  assert.throws(() => prepareDeposit(base, WALLET, '25', {}, { contract_address: 'nope', data: '0x' }), /malformed/);
});

test('approve calldata encodes spender and amount as 32-byte words', () => {
  assert.equal(
    erc20ApproveCalldata(VAULT, BigInt(1)),
    `0x095ea7b3${'0'.repeat(24)}${VAULT.slice(2)}${'0'.repeat(63)}1`,
  );
});

test('fees are read per network', () => {
  const fees = feesForNetwork({ list: [{ network: 'base', deposit_fee: '0', withdraw_fee: '1.5' }] }, 'base');
  assert.deepEqual(fees, { depositFee: '0', withdrawFee: '1.5' });
  assert.deepEqual(feesForNetwork(null, 'base'), { depositFee: null, withdrawFee: null });
});

// ---------------------------------------------------------------------------
// Withdrawals
// ---------------------------------------------------------------------------

const BASE = normalizeFundingNetworks(ALL).find((n) => n.network === 'base')!;
const LIMITS = { once: '1000', day: '5000', min_withdraw: '5' };
const FEES = { depositFee: '0', withdrawFee: '1' };

function confirmation(amount = '100'): WithdrawConfirmation {
  const built = buildWithdrawConfirmation(BASE, WALLET, amount, LIMITS, FEES);
  assert.ok(built.ok);
  return built.confirmation;
}

test('withdraw confirmation carries amount, asset, network, bound destination, limits and fee', () => {
  const c = confirmation('100.50');
  assert.deepEqual(c, {
    asset: 'USDT', network: 'base', chainId: 8453, tokenAddress: USDT_BASE, amount: '100.5',
    destination: WALLET, fee: '1', minWithdraw: '5', maxPerWithdrawal: '1000', maxPerDay: '5000',
  });
});

test('withdraw confirmation enforces minimum and limits', () => {
  const below = buildWithdrawConfirmation(BASE, WALLET, '4.99', LIMITS, FEES);
  assert.equal(below.ok, false);
  assert.equal(!below.ok && below.code, 'below_minimum');
  const above = buildWithdrawConfirmation(BASE, WALLET, '1000.01', LIMITS, FEES);
  assert.equal(!above.ok && above.code, 'above_limit');
  const invalid = buildWithdrawConfirmation(BASE, WALLET, '-1', LIMITS, FEES);
  assert.equal(!invalid.ok && invalid.code, 'invalid_amount');
  const disabled = buildWithdrawConfirmation({ ...BASE, withdrawEnabled: false }, WALLET, '10', LIMITS, FEES);
  assert.equal(!disabled.ok && disabled.code, 'withdraw_disabled');
});

test('submit requires confirm: true and an exact echo of the reviewed fields', () => {
  const expected = confirmation('100');
  assert.deepEqual(checkWithdrawEcho({ confirm: true, confirmation: { ...expected } }, expected), { ok: true });
  // Equivalent decimal spelling of the same amount is accepted.
  assert.deepEqual(checkWithdrawEcho({ confirm: true, confirmation: { ...expected, amount: '100.00' } }, expected), { ok: true });

  const missingConfirm = checkWithdrawEcho({ confirmation: expected }, expected);
  assert.equal(!missingConfirm.ok && missingConfirm.code, 'confirmation_required');
  const truthyNotTrue = checkWithdrawEcho({ confirm: 'true', confirmation: expected }, expected);
  assert.equal(!truthyNotTrue.ok && truthyNotTrue.code, 'confirmation_required');

  const thirdParty = checkWithdrawEcho({ confirm: true, confirmation: { ...expected, destination: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8' } }, expected);
  assert.equal(!thirdParty.ok && thirdParty.code, 'destination_not_bound_wallet');

  const feeChanged = checkWithdrawEcho({ confirm: true, confirmation: { ...expected, fee: '0.5' } }, expected);
  assert.equal(!feeChanged.ok && feeChanged.code, 'confirmation_changed');
  const otherNetwork = checkWithdrawEcho({ confirm: true, confirmation: { ...expected, network: 'arbitrum' } }, expected);
  assert.equal(!otherNetwork.ok && otherNetwork.code, 'confirmation_changed');
  const otherAmount = checkWithdrawEcho({ confirm: true, confirmation: { ...expected, amount: '101' } }, expected);
  assert.equal(!otherAmount.ok && otherAmount.code, 'confirmation_changed');
});

test('withdraw submit body carries r, v, s and the unchanged sign_data timestamp', () => {
  const c = confirmation('10');
  const body = withdrawSubmitBody(c, { r: '0x01', s: '0x02', v: 28 }, 1700000000123);
  assert.equal(body.timestamp, 1700000000123);
  assert.equal(body.to_address, WALLET);
  assert.equal(body.address, WALLET);
  assert.equal(body.v, 28);
});

test('withdraw sign_data is decoded from UTF-8 hex TypedData and validated', () => {
  const typed = {
    domain: { name: 'Vault', chainId: 8453, verifyingContract: VAULT },
    types: { EIP712Domain: [{ name: 'name', type: 'string' }], Withdraw: [{ name: 'amount', type: 'uint256' }] },
    primaryType: 'Withdraw',
    message: { amount: '10000000' },
  };
  const hex = `0x${Buffer.from(JSON.stringify(typed), 'utf8').toString('hex')}`;
  assert.deepEqual(decodeTypedDataHex(hex), typed);
  assert.throws(() => decodeTypedDataHex('0x7b7d'), /EIP-712/);
  assert.throws(() => decodeTypedDataHex('not hex'), /hex/);
});
