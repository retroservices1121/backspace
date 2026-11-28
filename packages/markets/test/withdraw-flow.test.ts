// Server-side withdrawal attempts: EIP-712 binding, one active attempt per
// user, submit replay, and recovery when Gate's answer is lost.
// Run with `pnpm --filter @backspace/markets test` (Node >= 18, CommonJS build).
//
// Signing keys are the public Hardhat development keys #0 and #1. They hold
// no funds and are not secrets. Gate is never called: every Platform request
// goes through an injected function.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { secp256k1 } from '@noble/curves/secp256k1';

import {
  bindWithdrawSignData,
  buildWithdrawConfirmation,
  bytesToHex,
  discardWithdrawAttempt,
  GateAccountError,
  GateBrokerError,
  hashTypedData,
  hexToBytes,
  isTerminalWithdrawState,
  issueWithdrawSignToken,
  matchesWithdrawTypedData,
  matchesWithdrawTypedDataExtras,
  normalizeFundingNetworks,
  recoverTypedDataAddress,
  startWithdrawPreview,
  submitBoundWithdrawal,
  verifyWithdrawSignToken,
  withdrawActivity,
  withdrawIdempotencyKey,
  type BrokerRequestOptions,
  type Eip712TypedData,
  type WithdrawAttemptRecord,
  type WithdrawAttemptState,
  type WithdrawAttemptStore,
  type WithdrawConfirmation,
  type WithdrawFlowDeps,
} from '../src/server';

const KEY_0 = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80';
const KEY_1 = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const WALLET = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const VAULT = '0x1111111111111111111111111111111111111111';
const USDT_BASE = '0x2222222222222222222222222222222222222222';
const SECRET = 'test-broker-secret';
const T0 = 1_800_000_000_000;
const GATE_TS = 1_800_000_000_123;

const NETWORK = normalizeFundingNetworks([{
  asset: 'USDT', network: 'base', chain_id: '8453', vm: 'evm', token_address: USDT_BASE, vault_address: VAULT,
  decimals: 6, deposit_enabled: true, withdraw_enabled: true, min_deposit: '10', min_withdraw: '5',
}])[0]!;

function terms(fee = '1'): WithdrawConfirmation {
  const built = buildWithdrawConfirmation(NETWORK, WALLET, '10', { once: '1000', day: '5000', min_withdraw: '5' }, { depositFee: '0', withdrawFee: fee });
  assert.ok(built.ok);
  return built.confirmation;
}

function sign(digest: Uint8Array, key = KEY_0): string {
  const signature = secp256k1.sign(digest, hexToBytes(key));
  return `0x${signature.toCompactHex()}${(27 + signature.recovery).toString(16)}`;
}

// ---------------------------------------------------------------------------
// EIP-712
// ---------------------------------------------------------------------------

test('EIP-712 digest matches the specification example and recovers its signer', () => {
  const mail: Eip712TypedData = {
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' }, { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' },
      ],
      Person: [{ name: 'name', type: 'string' }, { name: 'wallet', type: 'address' }],
      Mail: [{ name: 'from', type: 'Person' }, { name: 'to', type: 'Person' }, { name: 'contents', type: 'string' }],
    },
    primaryType: 'Mail',
    domain: { name: 'Ether Mail', version: '1', chainId: 1, verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC' },
    message: {
      from: { name: 'Cow', wallet: '0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826' },
      to: { name: 'Bob', wallet: '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB' },
      contents: 'Hello, Bob!',
    },
  };
  assert.equal(bytesToHex(hashTypedData(mail)), '0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2');
  const signature = '0x4355c47d63924e8a72e509b65029052eb6c299d53a04e167c5775fd466751c9d07299936d304c153f6443dfa05f40ff007d72911b6f72307f996231605b915621c';
  assert.equal(recoverTypedDataAddress(mail, signature), '0xcd2a3d9f938e13cd947ec05abc7fe734df8dd826');
  // Without explicit EIP712Domain types the domain type is derived from the keys present.
  const { EIP712Domain: _domain, ...rest } = mail.types;
  assert.equal(bytesToHex(hashTypedData({ ...mail, types: rest })), '0xbe609aee343fb3c4b28e1df9e632fca64fcfaede20f02e86244efddf30957bd2');
  assert.throws(() => hashTypedData({ ...mail, message: { ...mail.message, contents: 5 } }));
});

// ---------------------------------------------------------------------------
// Typed data from Gate
// ---------------------------------------------------------------------------

type Extra = { name: string; type: string; value: unknown };

function withdrawTypedData(reviewed: WithdrawConfirmation, extras: Extra[] = []): Eip712TypedData {
  return {
    domain: { name: 'Vault', chainId: 8453, verifyingContract: VAULT },
    types: {
      Withdraw: [
        { name: 'token_amount', type: 'uint256' }, { name: 'token_address', type: 'address' }, { name: 'to', type: 'address' },
        ...extras.map(({ name, type }) => ({ name, type })),
      ],
    },
    primaryType: 'Withdraw',
    message: {
      token_amount: '10000000', token_address: reviewed.tokenAddress, to: reviewed.destination,
      ...Object.fromEntries(extras.map(({ name, value }) => [name, value])),
    },
  };
}

test('fee, limit and timestamp fields in typed data must agree when present and may be absent', () => {
  const reviewed = terms();
  const check = (extras: Extra[], ts = GATE_TS) => {
    const data = withdrawTypedData(reviewed, extras);
    return matchesWithdrawTypedData(data, reviewed, NETWORK) && matchesWithdrawTypedDataExtras(data, reviewed, NETWORK, ts);
  };
  assert.equal(check([]), true);
  assert.equal(check([{ name: 'fee', type: 'uint256', value: '1000000' }, { name: 'timestamp', type: 'uint64', value: GATE_TS }]), true);
  assert.equal(check([{ name: 'fee', type: 'string', value: '1.0' }, { name: 'max_per_day', type: 'string', value: '5000' }]), true);
  assert.equal(check([{ name: 'timestamp', type: 'uint256', value: Math.floor(GATE_TS / 1000) }]), true);
  assert.equal(check([{ name: 'fee', type: 'uint256', value: '500000' }]), false);
  assert.equal(check([{ name: 'min_withdraw', type: 'string', value: '1' }]), false);
  assert.equal(check([{ name: 'timestamp', type: 'uint256', value: GATE_TS + 1 }]), false);
  assert.equal(check([{ name: 'fee', type: 'uint256', value: '0' }]), false);
  assert.equal(matchesWithdrawTypedDataExtras(withdrawTypedData({ ...reviewed, fee: null }, [{ name: 'fee', type: 'uint256', value: '0' }]), { ...reviewed, fee: null }, NETWORK, GATE_TS), false);
});

test('sign token authenticates the attempt, terms, Gate timestamp, typed-data digest and expiry', () => {
  const binding = { attemptId: 'a', confirmation: terms(), timestamp: GATE_TS, typedDataHash: `0x${'ab'.repeat(32)}`, expiresAt: T0 + 1000 };
  const token = issueWithdrawSignToken(SECRET, 'user-a', binding);
  assert.equal(verifyWithdrawSignToken(SECRET, 'user-a', binding, token, T0), true);
  assert.equal(verifyWithdrawSignToken(SECRET, 'user-a', binding, token, binding.expiresAt), false);
  assert.equal(verifyWithdrawSignToken(SECRET, 'user-b', binding, token, T0), false);
  assert.equal(verifyWithdrawSignToken('other-secret', 'user-a', binding, token, T0), false);
  for (const altered of [
    { ...binding, attemptId: 'b' }, { ...binding, timestamp: GATE_TS + 1 }, { ...binding, typedDataHash: `0x${'cd'.repeat(32)}` },
    { ...binding, confirmation: { ...binding.confirmation, fee: '2' } }, { ...binding, confirmation: { ...binding.confirmation, maxPerDay: '1' } },
  ]) {
    assert.equal(verifyWithdrawSignToken(SECRET, 'user-a', altered, token, T0), false);
  }
  assert.equal(verifyWithdrawSignToken(SECRET, 'user-a', binding, token.replace(/^\d+/, String(binding.expiresAt + 1)), T0), false);
});

// ---------------------------------------------------------------------------
// Flow fixtures
// ---------------------------------------------------------------------------

/** Mirrors the Prisma store: one active attempt per user, compare-and-set transitions. */
class MemoryAttempts implements WithdrawAttemptStore {
  rows: Array<WithdrawAttemptRecord & { authId: string; active: boolean }> = [];

  async findActive(authId: string) {
    const row = this.rows.find((item) => item.authId === authId && item.active);
    return row ? this.strip(row) : null;
  }

  async create(authId: string, record: WithdrawAttemptRecord) {
    if (this.rows.some((item) => item.authId === authId && item.active)) {
      throw new GateAccountError(409, 'withdraw_pending', 'pending');
    }
    this.rows.push({ ...record, authId, active: true });
    return { ...record };
  }

  async transition(authId: string, id: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>) {
    const row = this.rows.find((item) => item.id === id && item.authId === authId && item.active);
    if (!row || !from.includes(row.state)) return null;
    Object.assign(row, patch);
    if (isTerminalWithdrawState(row.state)) row.active = false;
    return this.strip(row);
  }

  private strip(row: WithdrawAttemptRecord & { authId: string; active: boolean }): WithdrawAttemptRecord {
    const { authId: _authId, active: _active, ...record } = row;
    return { ...record };
  }
}

type GateCall = { path: string; options: BrokerRequestOptions };

/** Scripted Gate Platform for one user. Mutate the fields to change Gate's answers. */
class FakeGate {
  calls: GateCall[] = [];

  history: Array<Record<string, unknown>> = [];

  historyBroken = false;

  statuses: Record<string, number> = {};

  extras: Extra[] = [];

  submit: (call: GateCall) => unknown = () => ({ success: true, event_id: 'event-1' });

  platform = async <T>(path: string, options: BrokerRequestOptions = {}): Promise<T> => {
    this.calls.push({ path, options });
    if (path === 'withdraw/history') {
      if (this.historyBroken) return { total: 1 } as T;
      return { items: this.history, total: this.history.length, page_size: 100 } as T;
    }
    if (path === 'withdraw/status') {
      const id = String((options.query || []).find(([name]) => name === 'event_id')?.[1] ?? '');
      return { status: this.statuses[id] ?? 0 } as T;
    }
    if (path === 'withdraw/sign_data') {
      const data = withdrawTypedData(terms(), this.extras);
      return { data: `0x${Buffer.from(JSON.stringify(data), 'utf8').toString('hex')}`, timestamp: GATE_TS } as T;
    }
    if (path === 'withdraw/submit') return this.submit({ path, options }) as T;
    throw new Error(`unexpected ${path}`);
  };

  count(path: string) {
    return this.calls.filter((call) => call.path === path).length;
  }
}

function harness(authId = 'user-a') {
  const store = new MemoryAttempts();
  const gate = new FakeGate();
  let now = T0;
  let ids = 0;
  const deps = (): WithdrawFlowDeps => ({
    authId, walletAddress: WALLET, secret: SECRET, store, platform: gate.platform, now: () => now, newId: () => `attempt-${++ids}`,
  });
  return { store, gate, deps, advance: (ms: number) => { now += ms; }, at: () => now };
}

async function previewAndSign(h: ReturnType<typeof harness>, key = KEY_0) {
  const preview = await startWithdrawPreview(h.deps(), terms());
  const input = { attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken };
  const bound = await bindWithdrawSignData(h.deps(), NETWORK, terms(), input);
  const signature = sign(hashTypedData(bound.typedData), key);
  return { preview, bound, submit: { ...input, signToken: bound.signToken, timestamp: bound.timestamp, signature } };
}

const code = (expected: string) => (error: unknown) => {
  assert.equal((error as GateAccountError).code, expected);
  return true;
};

// ---------------------------------------------------------------------------
// Binding and submit
// ---------------------------------------------------------------------------

test('preview, bound sign_data and submit send the bound payload with a stable attempt-derived key', async () => {
  const h = harness();
  const { bound, submit } = await previewAndSign(h);
  assert.equal(bound.timestamp, GATE_TS);
  const record = await h.store.findActive('user-a');
  assert.equal(record?.state, 'signed');
  assert.equal(record?.gateTimestamp, GATE_TS);
  assert.equal(record?.typedDataHash, bytesToHex(hashTypedData(bound.typedData)));

  const result = await submitBoundWithdrawal(h.deps(), submit);
  assert.deepEqual(result, { attemptId: 'attempt-1', success: true, event_id: 'event-1', state: 'submitted' });
  const call = h.gate.calls.find((item) => item.path === 'withdraw/submit')!;
  assert.equal(call.options.idempotencyKey, withdrawIdempotencyKey('attempt-1'));
  const body = call.options.body as Record<string, unknown>;
  assert.equal(body.timestamp, GATE_TS);
  assert.equal(body.to_address, WALLET);
  assert.equal((await h.store.findActive('user-a'))?.eventId, 'event-1');

  // A replay after success answers from the record without a second Gate submit.
  assert.equal((await submitBoundWithdrawal(h.deps(), submit)).event_id, 'event-1');
  assert.equal(h.gate.count('withdraw/submit'), 1);
});

test('submit rejects a tampered binding, timestamp, terms, preview or a signature from another wallet', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  const reject = (input: Record<string, unknown>, expected: string) => assert.rejects(submitBoundWithdrawal(h.deps(), input), code(expected));
  await reject({ ...submit, signToken: submit.signToken.replace(/.$/, (c) => (c === '0' ? '1' : '0')) }, 'invalid_withdraw_binding');
  await reject({ ...submit, timestamp: GATE_TS + 1 }, 'invalid_withdrawal');
  await reject({ ...submit, confirmation: { ...submit.confirmation, fee: '0.5' } }, 'confirmation_changed');
  await reject({ ...submit, previewToken: submit.previewToken.replace(/.$/, (c) => (c === '0' ? '1' : '0')) }, 'invalid_withdraw_preview');
  const record = (await h.store.findActive('user-a'))!;
  await reject({ ...submit, signature: sign(hexToBytes(record.typedDataHash!), KEY_1) }, 'invalid_withdrawal_signature');
  await reject({ ...submit, signature: sign(new Uint8Array(32)) }, 'invalid_withdrawal_signature');
  await reject({ ...submit, attemptId: 'attempt-9' }, 'withdraw_attempt_closed');
  assert.equal(h.gate.count('withdraw/submit'), 0);
  h.advance(16 * 60 * 1000);
  await reject(submit, 'withdraw_binding_expired');
});

test('sign_data is refused when Gate\'s typed data carries a fee or timestamp that disagrees', async () => {
  for (const extra of [{ name: 'fee', type: 'uint256', value: '2000000' }, { name: 'timestamp', type: 'uint256', value: 1 }]) {
    const h = harness();
    h.gate.extras = [extra];
    const preview = await startWithdrawPreview(h.deps(), terms());
    await assert.rejects(bindWithdrawSignData(h.deps(), NETWORK, terms(), {
      attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
    }), code('gate_withdraw_terms_mismatch'));
    assert.equal((await h.store.findActive('user-a'))?.state, 'previewed');
  }
});

test('sign_data with changed terms closes the unsigned review so a new one can start', async () => {
  const h = harness();
  const preview = await startWithdrawPreview(h.deps(), terms());
  await assert.rejects(bindWithdrawSignData(h.deps(), NETWORK, terms('2'), {
    attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
  }), code('confirmation_changed'));
  assert.equal(await h.store.findActive('user-a'), null);
  assert.equal(h.gate.count('withdraw/sign_data'), 0);
});

// ---------------------------------------------------------------------------
// One active attempt across devices
// ---------------------------------------------------------------------------

test('a second device cannot start a review or mint sign_data while an attempt is active', async () => {
  const h = harness();
  const first = await startWithdrawPreview(h.deps(), terms());
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), (error: unknown) => {
    const e = error as GateAccountError & { details?: { attempt?: { attemptId?: string } } };
    assert.equal(e.code, 'withdraw_pending');
    assert.equal(e.details?.attempt?.attemptId, first.attemptId);
    return true;
  });
  const input = { attemptId: first.attemptId, confirm: true, confirmation: first.confirmation, previewToken: first.previewToken };
  await bindWithdrawSignData(h.deps(), NETWORK, terms(), input);
  // The same preview cannot be bound twice (e.g. from another tab that copied it).
  await assert.rejects(bindWithdrawSignData(h.deps(), NETWORK, terms(), input), code('withdraw_pending'));
  assert.equal(h.gate.count('withdraw/sign_data'), 1);
});

test('submitted attempts block new reviews until Gate reports a terminal status', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  await submitBoundWithdrawal(h.deps(), submit);
  h.gate.statuses['event-1'] = 11;
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));
  assert.equal((await withdrawActivity(h.deps())).pending?.status, 11);
  h.gate.statuses['event-1'] = 20;
  assert.deepEqual(await withdrawActivity(h.deps()), { attempt: null, pending: null });
  assert.equal(h.store.rows[0]?.state, 'succeeded');
  const next = await startWithdrawPreview(h.deps(), terms());
  assert.equal(next.attemptId, 'attempt-2');
});

test('a pending Gate withdrawal with no local record still blocks, and unreadable history fails closed', async () => {
  const h = harness();
  h.gate.history = [{ event_id: 'elsewhere', status: 10, amount: '3', asset: 'USDT', network: 'base' }];
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));
  h.gate.history = [{ event_id: 'old', status: 20 }];
  h.gate.historyBroken = true;
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_history_unavailable'));
  assert.equal(h.store.rows.length, 0);
});

test('an expired preview that was never signed is closed and replaced', async () => {
  const h = harness();
  await startWithdrawPreview(h.deps(), terms());
  h.advance(11 * 60 * 1000);
  const next = await startWithdrawPreview(h.deps(), terms());
  assert.equal(next.attemptId, 'attempt-2');
  assert.equal(h.store.rows[0]?.state, 'expired');
});

// ---------------------------------------------------------------------------
// Submit outcomes
// ---------------------------------------------------------------------------

test('a definitive Gate rejection closes the attempt so a new review can start', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.gate.submit = () => { throw new GateBrokerError(400, 'BALANCE_NOT_ENOUGH', 'Insufficient'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_balance_not_enough'));
  assert.equal(h.store.rows[0]?.state, 'failed');
  assert.equal(await h.store.findActive('user-a'), null);
  assert.equal((await startWithdrawPreview(h.deps(), terms())).attemptId, 'attempt-2');
});

test('a lost or eventless submit keeps the attempt, replays the same payload, and is matched from history', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.gate.submit = () => { throw new GateBrokerError(502, null, 'Gate unavailable'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));
  assert.equal((await h.store.findActive('user-a'))?.state, 'unconfirmed');
  await assert.rejects(startWithdrawPreview(h.deps(), terms('2')), code('withdraw_pending'));

  // Replay after the fee changed upstream: the bound terms are resent unchanged.
  h.gate.submit = () => ({ success: true });
  h.advance(60 * 1000);
  assert.deepEqual(await submitBoundWithdrawal(h.deps(), submit), { attemptId: 'attempt-1', success: false, state: 'unconfirmed' });
  const sent = h.gate.calls.filter((call) => call.path === 'withdraw/submit');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0]!.options.body, sent[1]!.options.body);
  assert.equal(sent[0]!.options.idempotencyKey, sent[1]!.options.idempotencyKey);
  assert.equal((sent[1]!.options.body as { timestamp: number }).timestamp, GATE_TS);

  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.replayable, true);
  assert.equal(view.attempt?.discardable, false);

  // Gate's history later shows the withdrawal (no event id was ever returned).
  h.gate.history = [{ event_id: 'event-9', status: 20, amount: '10.000000', asset: 'USDT', network: 'base', created_at: Math.floor((T0 + 1000) / 1000) }];
  h.gate.statuses['event-9'] = 20;
  assert.deepEqual(await withdrawActivity(h.deps()), { attempt: null, pending: null });
  assert.equal(h.store.rows[0]?.eventId, 'event-9');
  assert.equal(h.store.rows[0]?.state, 'succeeded');
});

test('a stuck unconfirmed attempt becomes discardable only after its replay window with nothing pending at Gate', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), code('withdraw_not_discardable'));

  h.advance(16 * 60 * 1000);
  // An unrelated older withdrawal does not match; a pending one still blocks discarding.
  h.gate.history = [
    { event_id: 'older', status: 20, amount: '10', asset: 'USDT', network: 'base', created_at: Math.floor((T0 - 3600_000) / 1000) },
    { event_id: 'other', status: 10, amount: '7', asset: 'USDT', network: 'base', created_at: Math.floor(T0 / 1000) },
  ];
  assert.equal((await withdrawActivity(h.deps())).attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), code('withdraw_not_discardable'));

  h.gate.history = [h.gate.history[0]!];
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.discardable, true);
  assert.equal(view.attempt?.replayable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-9' }), code('withdraw_not_discardable'));
  assert.deepEqual(await discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), { attempt: null, pending: null });
  assert.equal(h.store.rows[0]?.state, 'discarded');
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('withdraw_attempt_closed'));
  // A new review does not need the old fee or limits.
  assert.equal((await startWithdrawPreview(h.deps(), terms('3'))).attemptId, 'attempt-2');
});

test('an unsigned review open on another device can be discarded, and then cannot be signed', async () => {
  const h = harness();
  const preview = await startWithdrawPreview(h.deps(), terms());
  assert.equal((await withdrawActivity(h.deps())).attempt?.discardable, true);
  await discardWithdrawAttempt(h.deps(), { attemptId: preview.attemptId });
  await assert.rejects(bindWithdrawSignData(h.deps(), NETWORK, terms(), {
    attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
  }), code('withdraw_attempt_closed'));
  assert.equal(h.gate.count('withdraw/sign_data'), 0);
});
