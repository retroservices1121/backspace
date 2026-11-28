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
  BROKER_REQUEST_TIMEOUT_MS,
  BrokerDispatchDeadlineError,
  bindWithdrawSignData,
  buildWithdrawConfirmation,
  bytesToHex,
  discardWithdrawAttempt,
  GateAccountError,
  GateBrokerClient,
  GateBrokerError,
  hashTypedData,
  hexToBytes,
  isTerminalWithdrawState,
  issueWithdrawSignToken,
  matchesAttemptRow,
  matchesWithdrawTypedData,
  matchesWithdrawTypedDataExtras,
  normalizeFundingNetworks,
  recoverTypedDataAddress,
  startWithdrawPreview,
  submitBoundWithdrawal,
  verifyWithdrawSignToken,
  withdrawActivity,
  withdrawIdempotencyKey,
  WITHDRAW_SEND_SETTLE_MS,
  WITHDRAW_SIGN_TTL_MS,
  type BrokerRequestOptions,
  type Eip712TypedData,
  type WithdrawAttemptRecord,
  type WithdrawAttemptState,
  type WithdrawAttemptStore,
  type WithdrawConfirmation,
  type WithdrawFlowDeps,
  type WithdrawTransitionGuard,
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
  private version = 0;

  rows: Array<WithdrawAttemptRecord & { authId: string; active: boolean }> = [];

  /** The store's own clock at the write (the harness clock; the database clock in Prisma). */
  clock: () => number = () => { throw new Error('MemoryAttempts clock not set'); };

  /** Runs just before a clock-guarded compare-and-set evaluates (a slow write), once armed. */
  beforeClockedWrite: () => void = () => undefined;

  async readClock() {
    return this.clock();
  }

  async sendDispatchBudget(authId: string, id: string, claim: string, dispatchWindow: number) {
    const row = this.rows.find((item) => item.id === id && item.authId === authId && item.active);
    if (!row || !['submitted', 'unconfirmed'].includes(row.state) || row.eventId !== null
      || row.sendClaim !== claim || row.lastSendAt === null || row.bindingExpiresAt === null) return null;
    return Math.min(row.bindingExpiresAt, row.lastSendAt + dispatchWindow) - this.clock();
  }

  async findActive(authId: string) {
    const row = this.rows.find((item) => item.authId === authId && item.active);
    return row ? this.strip(row) : null;
  }

  async findOtherAttemptEventIds(authId: string, id: string, eventIds: string[]) {
    return this.rows.flatMap((row) =>
      row.authId === authId && row.id !== id && row.eventId !== null && eventIds.includes(row.eventId)
        ? [row.eventId] : []);
  }

  async create(authId: string, record: WithdrawAttemptRecord) {
    if (this.rows.some((item) => item.authId === authId && item.active)) {
      throw new GateAccountError(409, 'withdraw_pending', 'pending');
    }
    this.rows.push({ ...record, authId, active: true });
    return { ...record };
  }

  async transition(authId: string, id: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>, guard?: WithdrawTransitionGuard) {
    if (guard?.claimSend !== undefined || guard?.quietFor !== undefined) {
      this.beforeClockedWrite();
      if (guard.claimSend !== undefined) assert.ok(!('lastSendAt' in patch) && !('submittedAt' in patch), 'send times come from the store clock');
    }
    const at = this.clock();
    const row = this.rows.find((item) => item.id === id && item.authId === authId && item.active);
    if (!row || !from.includes(row.state) || (guard?.noEvent && row.eventId !== null)) return null;
    if (guard?.claimSend !== undefined && (row.bindingExpiresAt === null || row.bindingExpiresAt <= at)) return null;
    if (guard?.claimSend === 'first' && row.submittedAt !== null) return null;
    const lastSendAt = row.lastSendAt ?? row.submittedAt;
    if (guard?.quietFor !== undefined && lastSendAt !== null && lastSendAt > at - guard.quietFor) return null;
    if (guard?.bindingQuietFor !== undefined && row.submittedAt !== null && row.bindingExpiresAt !== null
      && row.bindingExpiresAt > at - guard.bindingQuietFor) return null;
    Object.assign(row, patch, { sendClaim: String(++this.version) });
    if (guard?.claimSend !== undefined) row.lastSendAt = at;
    if (guard?.claimSend === 'first') row.submittedAt = at;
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
    if (options.dispatchBudget) {
      const budget = await options.dispatchBudget();
      if (budget === null || budget <= 0) throw new BrokerDispatchDeadlineError();
    }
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
    authId, walletAddress: WALLET, secret: SECRET, store, platform: gate.platform, newId: () => `attempt-${++ids}`,
  });
  store.clock = () => now;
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

test('a lost or eventless submit keeps the attempt, replays the same payload, until a replay returns its event ID', async () => {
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
  assert.equal((await withdrawActivity(h.deps())).attempt?.eventId, null);
  assert.equal(h.gate.count('withdraw/status'), 0);
  h.gate.submit = () => ({ success: true, event_id: 'event-9' });
  assert.equal((await submitBoundWithdrawal(h.deps(), submit)).event_id, 'event-9');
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

test('history captured before the settlement deadline cannot authorize discard', async () => {
  const h = harness();
  const { bound, submit } = await previewAndSign(h);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));

  const deadline = bound.expiresAt + WITHDRAW_SEND_SETTLE_MS;
  h.advance(deadline - h.at() - 1);
  const platform = h.gate.platform;
  h.gate.platform = async <T>(path: string, options?: BrokerRequestOptions): Promise<T> => {
    const response = await platform<T>(path, options);
    if (path === 'withdraw/history' && h.at() < deadline) {
      h.advance(2);
      h.gate.history = [{
        event_id: 'event-late', status: 10, amount: '10', asset: 'USDT', network: 'base', created_at: Math.floor(T0 / 1000),
      }];
    }
    return response;
  };

  await assert.rejects(discardWithdrawAttempt(h.deps(), submit), code('withdraw_not_discardable'));
  assert.equal(h.at(), deadline + 1);
  assert.equal((await h.store.findActive('user-a'))?.id, submit.attemptId);

  h.gate.statuses['event-late'] = 10;
  await assert.rejects(discardWithdrawAttempt(h.deps(), submit), code('withdraw_not_discardable'));
  const active = await h.store.findActive('user-a');
  assert.equal(active?.id, submit.attemptId);
  assert.equal(active?.eventId, null);
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));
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

// ---------------------------------------------------------------------------
// History matching and replay outcomes
// ---------------------------------------------------------------------------

test('an older completed withdrawal of the same amount never settles the current eventless submit', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.advance(5 * 60 * 1000);
  const submittedAt = h.at();
  h.gate.submit = () => ({ success: true });
  assert.equal((await submitBoundWithdrawal(h.deps(), submit)).state, 'unconfirmed');
  const row = { status: 20, amount: '10', asset: 'USDT', network: 'base' };
  h.gate.history = [
    // One minute before the first submit: a different, earlier withdrawal.
    { ...row, event_id: 'older', created_at: Math.floor((submittedAt - 60_000) / 1000) },
    // Same amount but no usable timestamp.
    { ...row, event_id: 'undated' },
    { ...row, event_id: 'bad-time', created_at: 'yesterday' },
  ];
  h.gate.statuses.older = 20;
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.state, 'unconfirmed');
  assert.equal(view.attempt?.eventId, null);
  assert.equal(view.attempt?.replayable, true);
  assert.equal(h.store.rows[0]?.eventId, null);

  h.gate.history = [{ ...row, event_id: 'this-one', created_at: submittedAt / 1000 }];
  h.gate.statuses['this-one'] = 20;
  h.gate.submit = () => ({ success: true, event_id: 'this-one' });
  assert.equal((await submitBoundWithdrawal(h.deps(), submit)).event_id, 'this-one');
  assert.deepEqual(await withdrawActivity(h.deps()), { attempt: null, pending: null });
  assert.equal(h.store.rows[0]?.eventId, 'this-one');
});

test('a replay refused with a 4xx after an indeterminate first send stays unconfirmed and replayable', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));
  assert.equal((await h.store.findActive('user-a'))?.state, 'unconfirmed');

  h.gate.submit = () => { throw new GateBrokerError(400, 'BALANCE_NOT_ENOUGH', 'Insufficient'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_balance_not_enough'));
  const record = await h.store.findActive('user-a');
  assert.equal(record?.state, 'unconfirmed');
  assert.equal(record?.id, 'attempt-1');
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.replayable, true);
  assert.equal(view.attempt?.discardable, false);
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));
  assert.equal(h.store.rows.length, 1);

  // History later shows the first send landed.
  h.gate.history = [{ event_id: 'event-7', status: 10, amount: '10', asset: 'USDT', network: 'base', created_at: Math.floor(T0 / 1000) }];
  h.gate.statuses['event-7'] = 10;
  assert.equal((await withdrawActivity(h.deps())).attempt?.eventId, null);
});

test('a rejection never fails an attempt that already has a Gate event id', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  // While the first send is in flight, a concurrent replay's response stores Gate's event id.
  h.gate.submit = () => {
    const row = h.store.rows[0]!;
    row.eventId = 'event-5';
    row.gateStatus = 10;
    throw new GateBrokerError(400, 'BALANCE_NOT_ENOUGH', 'Insufficient');
  };
  assert.deepEqual(await submitBoundWithdrawal(h.deps(), submit), { attemptId: 'attempt-1', success: true, event_id: 'event-5', state: 'submitted' });
  const record = await h.store.findActive('user-a');
  assert.equal(record?.state, 'submitted');
  assert.equal(record?.eventId, 'event-5');

  // Settled by the event's status instead.
  h.gate.statuses['event-5'] = 20;
  assert.deepEqual(await withdrawActivity(h.deps()), { attempt: null, pending: null });
  assert.equal(h.store.rows[0]?.state, 'succeeded');
});

test('a first-send rejection does not fail an attempt a concurrent replay already marked unconfirmed', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  let replayed: Promise<unknown> | null = null;
  h.gate.submit = async () => {
    // A second tab replays while this first send is still waiting on Gate.
    h.gate.submit = () => ({ success: true });
    replayed = submitBoundWithdrawal(h.deps(), submit);
    while (h.store.rows[0]!.state !== 'unconfirmed') await new Promise((resolve) => setImmediate(resolve));
    throw new GateBrokerError(400, 'BALANCE_NOT_ENOUGH', 'Insufficient');
  };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_balance_not_enough'));
  assert.deepEqual(await replayed, { attemptId: 'attempt-1', success: false, state: 'unconfirmed' });
  assert.equal((await h.store.findActive('user-a'))?.state, 'unconfirmed');
});

test('nested fee or timestamp fields in Gate typed data must agree', () => {
  const reviewed = terms();
  const nested = (inner: Extra[]): Eip712TypedData => {
    const base = withdrawTypedData(reviewed);
    return {
      ...base,
      types: {
        Withdraw: [...base.types.Withdraw!, { name: 'meta', type: 'Meta' }, { name: 'parts', type: 'Part[]' }],
        Meta: [{ name: 'detail', type: 'Detail' }],
        Detail: inner.map(({ name, type }) => ({ name, type })),
        Part: [{ name: 'fee', type: 'uint256' }],
      },
      message: {
        ...base.message,
        meta: { detail: Object.fromEntries(inner.map(({ name, value }) => [name, value])) },
        parts: [{ fee: '1000000' }],
      },
    };
  };
  const check = (data: Eip712TypedData) => matchesWithdrawTypedData(data, reviewed, NETWORK)
    && matchesWithdrawTypedDataExtras(data, reviewed, NETWORK, GATE_TS);
  assert.equal(check(nested([{ name: 'fee', type: 'uint256', value: '1000000' }, { name: 'timestamp', type: 'uint64', value: GATE_TS }])), true);
  assert.equal(check(nested([{ name: 'fee', type: 'uint256', value: '2000000' }])), false);
  assert.equal(check(nested([{ name: 'timestamp', type: 'uint64', value: GATE_TS + 1 }])), false);
  assert.equal(check(nested([{ name: 'max_per_day', type: 'string', value: '1' }])), false);
  const badArray = nested([]);
  (badArray.message.parts as Array<{ fee: string }>)[0]!.fee = '1';
  assert.equal(check(badArray), false);
  // A struct value that does not fit its declared type is refused.
  const malformed = nested([]);
  malformed.message.meta = 'oops';
  assert.equal(check(malformed), false);
});

test('sign_data is refused when a nested typed-data fee disagrees', async () => {
  const h = harness();
  const reviewed = terms();
  const base = withdrawTypedData(reviewed);
  const data: Eip712TypedData = {
    ...base,
    types: { Withdraw: [...base.types.Withdraw!, { name: 'cost', type: 'Cost' }], Cost: [{ name: 'fee', type: 'uint256' }] },
    message: { ...base.message, cost: { fee: '3000000' } },
  };
  const platform = h.gate.platform;
  const deps = (): WithdrawFlowDeps => ({
    ...h.deps(),
    platform: async <T>(path: string, options?: BrokerRequestOptions) => (path === 'withdraw/sign_data'
      ? { data: `0x${Buffer.from(JSON.stringify(data), 'utf8').toString('hex')}`, timestamp: GATE_TS } as T
      : platform<T>(path, options)),
  });
  const preview = await startWithdrawPreview(deps(), reviewed);
  await assert.rejects(bindWithdrawSignData(deps(), NETWORK, reviewed, {
    attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
  }), code('gate_withdraw_terms_mismatch'));
  assert.equal((await h.store.findActive('user-a'))?.state, 'previewed');
});

// ---------------------------------------------------------------------------
// Discard races, history matching and signed-domain checks
// ---------------------------------------------------------------------------

test('discard never closes an attempt that gained a Gate event id after it was checked', async () => {
  class LateEventStore extends MemoryAttempts {
    async transition(authId: string, id: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>, guard?: WithdrawTransitionGuard) {
      // A submit response stores Gate's event id on the row without changing its state.
      if (patch.state === 'discarded') Object.assign(this.rows[0]!, { eventId: 'event-late', gateStatus: 10 });
      return super.transition(authId, id, from, patch, guard);
    }
  }
  const h = harness();
  const store = new LateEventStore();
  store.clock = h.at;
  const deps = (): WithdrawFlowDeps => ({ ...h.deps(), store });
  const preview = await startWithdrawPreview(deps(), terms());
  const input = { attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken };
  const bound = await bindWithdrawSignData(deps(), NETWORK, terms(), input);
  const submit = { ...input, signToken: bound.signToken, timestamp: bound.timestamp, signature: sign(hashTypedData(bound.typedData)) };
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(deps(), submit), code('gate_unavailable'));
  h.advance(16 * 60 * 1000);
  assert.equal((await withdrawActivity(deps())).attempt?.discardable, true);

  await assert.rejects(discardWithdrawAttempt(deps(), { attemptId: 'attempt-1' }), code('withdraw_pending'));
  // The attempt remains active with the event ID stored by the concurrent response.
  const record = await store.findActive('user-a');
  assert.equal(record?.state, 'submitted');
  assert.equal(record?.eventId, 'event-late');
  assert.ok(!store.rows.some((row) => row.state === 'discarded'));
  // With an event id it is settled by status, never discarded.
  const view = await withdrawActivity(deps());
  assert.equal(view.attempt?.discardable, false);
  assert.equal(view.pending?.event_id, 'event-late');
  await assert.rejects(startWithdrawPreview(deps(), terms('3')), code('withdraw_pending'));
});

test('an in-flight first send is not discardable, even after the replay window expires', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  // Send just before the binding expires and keep Gate's answer outstanding.
  h.advance(WITHDRAW_SIGN_TTL_MS - 5_000);
  let answer: (value: unknown) => void = () => undefined;
  h.gate.submit = () => new Promise((resolve) => { answer = resolve; });
  const sending = submitBoundWithdrawal(h.deps(), submit);
  while (h.store.rows[0]!.state !== 'submitted') await new Promise((resolve) => setImmediate(resolve));

  h.advance(10_000);
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.state, 'submitted');
  assert.equal(view.attempt?.replayable, false);
  assert.equal(view.attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), code('withdraw_not_discardable'));
  assert.equal(h.store.rows[0]?.state, 'submitted');

  // Gate answers with an event id: settled by status, still not discardable.
  answer({ success: true, event_id: 'event-3' });
  assert.equal((await sending).event_id, 'event-3');
  h.advance(WITHDRAW_SEND_SETTLE_MS);
  assert.equal((await withdrawActivity(h.deps())).attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), code('withdraw_not_discardable'));
});

test('a first send lost mid-flight is reconciled to unconfirmed only after it can no longer be outstanding', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.advance(WITHDRAW_SIGN_TTL_MS - 5_000);
  // The process handling the send died: the row stays `submitted` with no event id.
  h.gate.submit = () => new Promise(() => undefined);
  void submitBoundWithdrawal(h.deps(), submit);
  while (h.store.rows[0]!.state !== 'submitted') await new Promise((resolve) => setImmediate(resolve));

  h.advance(WITHDRAW_SEND_SETTLE_MS - 1_000);
  assert.equal((await withdrawActivity(h.deps())).attempt?.state, 'submitted');
  h.advance(2_000);
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.state, 'unconfirmed');
  assert.equal(view.attempt?.discardable, false);
  // A replay started just before expiry may still be outstanding until the settle window after expiry.
  h.advance(WITHDRAW_SEND_SETTLE_MS);
  assert.equal((await withdrawActivity(h.deps())).attempt?.discardable, true);
  assert.deepEqual(await discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), { attempt: null, pending: null });
});

/** A store whose reads take `delay` ms of the harness clock (a slow database), once armed. */
class SlowReadAttempts extends MemoryAttempts {
  delay = 0;

  onRead: (ms: number) => void = () => undefined;

  async findActive(authId: string) {
    const row = await super.findActive(authId);
    if (this.delay) {
      this.onRead(this.delay);
      this.delay = 0;
    }
    return row;
  }
}

function slowHarness() {
  const h = harness();
  const store = new SlowReadAttempts();
  store.clock = h.at;
  store.onRead = h.advance;
  const deps = (): WithdrawFlowDeps => ({ ...h.deps(), store });
  return { ...h, store, deps };
}

async function signWith(deps: () => WithdrawFlowDeps) {
  const preview = await startWithdrawPreview(deps(), terms());
  const input = { attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken };
  const bound = await bindWithdrawSignData(deps(), NETWORK, terms(), input);
  return { bound, submit: { ...input, signToken: bound.signToken, timestamp: bound.timestamp, signature: sign(hashTypedData(bound.typedData)) } };
}

test('a replay admitted just before expiry whose send would be claimed after expiry never calls Gate', async () => {
  const h = slowHarness();
  const { bound, submit } = await signWith(h.deps);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));
  const firstSend = (await h.store.findActive('user-a'))!;
  assert.equal(firstSend.state, 'unconfirmed');
  assert.equal(firstSend.lastSendAt, T0);

  // Admitted 1 ms before expiry; the database read takes until after the assumed quiet period.
  h.advance(bound.expiresAt - 1 - h.at());
  h.store.delay = WITHDRAW_SEND_SETTLE_MS + 1_000;
  h.gate.submit = () => { throw new Error('replay must not be sent'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('withdraw_binding_expired'));
  assert.equal(h.gate.count('withdraw/submit'), 1);
  // Nothing was claimed at the early clock sample: no new send marker, state unchanged.
  const after = (await h.store.findActive('user-a'))!;
  assert.equal(after.state, 'unconfirmed');
  assert.equal(after.lastSendAt, T0);
});

test('a first send admitted just before expiry but claimed after it stays unsent and expires', async () => {
  const h = slowHarness();
  const { bound, submit } = await signWith(h.deps);
  h.advance(bound.expiresAt - 1 - h.at());
  h.store.delay = 5;
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('withdraw_binding_expired'));
  assert.equal(h.gate.count('withdraw/submit'), 0);
  const record = h.store.rows[0]!;
  assert.equal(record.state, 'signed');
  assert.equal(record.submittedAt, null);
  assert.equal(record.lastSendAt, null);
  // Never sent, so the usual expiry of unsent attempts applies.
  assert.deepEqual(await withdrawActivity(h.deps()), { attempt: null, pending: null });
  assert.equal(record.state, 'expired');
});

/** A store whose clock-guarded writes (send claims, quiet checks) take `writeDelay` ms, and may stall after a claim. */
class SlowWriteAttempts extends MemoryAttempts {
  writeDelay = 0;

  afterClaimDelay = 0;

  onDelay: (ms: number) => void = () => undefined;

  constructor() {
    super();
    this.beforeClockedWrite = () => {
      if (!this.writeDelay) return;
      this.onDelay(this.writeDelay);
      this.writeDelay = 0;
    };
  }

  async transition(authId: string, id: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>, guard?: WithdrawTransitionGuard) {
    const result = await super.transition(authId, id, from, patch, guard);
    if (result && guard?.claimSend && this.afterClaimDelay) {
      // The claim committed, but the worker has yet to resume.
      this.onDelay(this.afterClaimDelay);
      this.afterClaimDelay = 0;
    }
    return result;
  }
}

function slowWriteHarness() {
  const h = harness();
  const store = new SlowWriteAttempts();
  store.clock = h.at;
  store.onDelay = h.advance;
  const deps = (): WithdrawFlowDeps => ({ ...h.deps(), store });
  return { ...h, store, deps };
}

test('a first send whose claim write lands after expiry is not claimed, never reaches Gate and stays unsent', async () => {
  const h = slowWriteHarness();
  const { bound, submit } = await signWith(h.deps);
  // Every handler check passes 1 ms before expiry; the claim UPDATE itself is slow.
  h.advance(bound.expiresAt - 1 - h.at());
  h.store.writeDelay = 5;
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('withdraw_binding_expired'));
  assert.equal(h.gate.count('withdraw/submit'), 0);
  const record = h.store.rows[0]!;
  assert.equal(record.state, 'signed');
  assert.equal(record.submittedAt, null);
  assert.equal(record.lastSendAt, null);
  assert.equal(record.signatureHash, null);
});

test('a replay whose claim write lands after expiry is not claimed and keeps the earlier send marker', async () => {
  const h = slowWriteHarness();
  const { bound, submit } = await signWith(h.deps);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));
  assert.equal(h.store.rows[0]!.lastSendAt, T0);

  h.advance(bound.expiresAt - 1 - h.at());
  h.store.writeDelay = WITHDRAW_SEND_SETTLE_MS + 1_000;
  h.gate.submit = () => { throw new Error('replay must not be sent'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('withdraw_binding_expired'));
  assert.equal(h.gate.count('withdraw/submit'), 1);
  const after = h.store.rows[0]!;
  assert.equal(after.state, 'unconfirmed');
  assert.equal(after.lastSendAt, T0);
  assert.equal(after.submittedAt, T0);
});

test('a slow claim write that still lands before expiry records the write time, so discard waits for that send', async () => {
  const h = slowWriteHarness();
  const { bound, submit } = await signWith(h.deps);
  const admittedAt = bound.expiresAt - 3_000;
  h.advance(admittedAt - h.at());
  h.store.writeDelay = 2_000;
  let answer: (value: unknown) => void = () => undefined;
  h.gate.submit = () => new Promise((resolve) => { answer = resolve; });
  const sending = submitBoundWithdrawal(h.deps(), submit);
  while (h.gate.count('withdraw/submit') < 1) await new Promise((resolve) => setImmediate(resolve));
  const claimed = h.store.rows[0]!;
  assert.equal(claimed.state, 'submitted');
  assert.equal(claimed.lastSendAt, admittedAt + 2_000);
  assert.equal(claimed.submittedAt, admittedAt + 2_000);

  // Past the settle window measured from admission, but not from the write: still in flight.
  h.advance(WITHDRAW_SEND_SETTLE_MS - 1_000);
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.state, 'submitted');
  assert.equal(view.attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), code('withdraw_not_discardable'));
  // The write-time quiet check refuses too.
  assert.equal(await h.store.transition('user-a', 'attempt-1', ['submitted'], { state: 'discarded' }, { noEvent: true, quietFor: WITHDRAW_SEND_SETTLE_MS }), null);

  answer({ success: true, event_id: 'event-slow' });
  assert.equal((await sending).event_id, 'event-slow');
});

test('a claimed send held up before dispatch past its budget is not sent and stays replay-safe', async () => {
  const h = slowWriteHarness();
  const { submit } = await signWith(h.deps);
  h.store.afterClaimDelay = WITHDRAW_SEND_SETTLE_MS - BROKER_REQUEST_TIMEOUT_MS;
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('withdraw_binding_expired'));
  assert.equal(h.gate.count('withdraw/submit'), 0);
  const record = h.store.rows[0]!;
  // Claimed, so it is treated as possibly sent: unconfirmed, never discardable before it settles.
  assert.equal(record.state, 'unconfirmed');
  assert.equal(record.lastSendAt, T0);
  assert.equal((await withdrawActivity(h.deps())).attempt?.discardable, false);
});

test('a claimed replay keeps discard blocked until its send settles, and its late success still stores the event id', async () => {
  const h = harness();
  const { bound, submit } = await previewAndSign(h);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));

  // Replay claimed 1 ms before expiry; Gate's answer is outstanding.
  h.advance(bound.expiresAt - 1 - h.at());
  let answer: (value: unknown) => void = () => undefined;
  h.gate.submit = () => new Promise((resolve) => { answer = resolve; });
  const replay = submitBoundWithdrawal(h.deps(), submit);
  while (h.gate.count('withdraw/submit') < 2) await new Promise((resolve) => setImmediate(resolve));
  const claimed = (await h.store.findActive('user-a'))!;
  assert.equal(claimed.lastSendAt, bound.expiresAt - 1);
  assert.equal(claimed.submittedAt, T0);

  // The binding and replay window have expired, but the send may still be outstanding.
  h.advance(WITHDRAW_SEND_SETTLE_MS - 1_000);
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.replayable, false);
  assert.equal(view.attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), code('withdraw_not_discardable'));

  answer({ success: true, event_id: 'event-late' });
  assert.equal((await replay).event_id, 'event-late');
  const record = (await h.store.findActive('user-a'))!;
  assert.equal(record.eventId, 'event-late');
  assert.equal(record.state, 'submitted');
  await assert.rejects(startWithdrawPreview(h.deps(), terms('3')), code('withdraw_pending'));
});

test('a completed withdrawal reported at the start of the submit second blocks discard until identified', async () => {
  const h = harness();
  const { bound, submit } = await previewAndSign(h);
  h.advance(500);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));
  assert.equal(h.store.rows[0]?.submittedAt, T0 + 500);

  let answer: (value: unknown) => void = () => undefined;
  h.gate.submit = () => new Promise((resolve) => { answer = resolve; });
  const replay = submitBoundWithdrawal(h.deps(), submit);
  while (h.gate.count('withdraw/submit') < 2) await new Promise((resolve) => setImmediate(resolve));

  h.advance(bound.expiresAt + WITHDRAW_SEND_SETTLE_MS - h.at());
  for (const created_at of [T0 / 1000, T0]) {
    h.gate.history = [{
      event_id: 'event-floored', status: 20, amount: '10', asset: 'USDT', network: 'base', created_at,
    }];
    const view = await withdrawActivity(h.deps());
    assert.equal(view.attempt?.state, 'unconfirmed');
    assert.equal(view.attempt?.eventId, null);
    assert.equal(view.attempt?.discardable, false);
    await assert.rejects(discardWithdrawAttempt(h.deps(), submit), code('withdraw_not_discardable'));
    await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));
  }

  h.gate.statuses['event-floored'] = 20;
  answer({ success: true, event_id: 'event-floored' });
  assert.equal((await replay).event_id, 'event-floored');
  assert.deepEqual(await withdrawActivity(h.deps()), { attempt: null, pending: null });
  assert.equal(h.store.rows[0]?.state, 'succeeded');
  assert.equal((await startWithdrawPreview(h.deps(), terms())).attemptId, 'attempt-2');
});

test('the discard compare-and-set refuses while the latest claimed send is within its settle window', async () => {
  // Another server claimed a send (recording lastSendAt) after this discard checked the attempt.
  class LateSendStore extends MemoryAttempts {
    sendAt: () => number = () => 0;

    async transition(authId: string, id: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>, guard?: WithdrawTransitionGuard) {
      if (patch.state === 'discarded') this.rows[0]!.lastSendAt = this.sendAt();
      return super.transition(authId, id, from, patch, guard);
    }
  }
  const h = harness();
  const store = new LateSendStore();
  store.clock = h.at;
  store.sendAt = () => h.at() - 1;
  const deps = (): WithdrawFlowDeps => ({ ...h.deps(), store });
  const { submit } = await signWith(deps);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(deps(), submit), code('gate_unavailable'));
  h.advance(16 * 60 * 1000);
  assert.equal((await withdrawActivity(deps())).attempt?.discardable, true);

  await assert.rejects(discardWithdrawAttempt(deps(), { attemptId: 'attempt-1' }), code('withdraw_pending'));
  assert.ok(!store.rows.some((row) => row.state === 'discarded'));
  // Reconcile now sees the outstanding send: not discardable until it settles.
  assert.equal((await withdrawActivity(deps())).attempt?.discardable, false);
  h.advance(WITHDRAW_SEND_SETTLE_MS);
  store.sendAt = () => store.rows[0]!.lastSendAt!;
  assert.equal((await withdrawActivity(deps())).attempt?.discardable, true);
  assert.deepEqual(await discardWithdrawAttempt(deps(), { attemptId: 'attempt-1' }), { attempt: null, pending: null });
});

test('an equal-timestamp completed withdrawal visible before preview cannot settle a lost submit', async () => {
  const h = harness();
  h.gate.history = [{
    event_id: 'older-unclaimed', status: 20, amount: '10', asset: 'USDT', network: 'base', created_at: T0 / 1000,
  }];
  const { submit } = await previewAndSign(h);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), submit), code('gate_unavailable'));
  assert.equal(h.store.rows[0]?.submittedAt, T0);
  h.advance(WITHDRAW_SIGN_TTL_MS + WITHDRAW_SEND_SETTLE_MS);

  const activity = await withdrawActivity(h.deps());
  assert.equal(activity.attempt?.attemptId, submit.attemptId);
  assert.equal(activity.attempt?.state, 'unconfirmed');
  assert.equal(activity.attempt?.discardable, false);
  assert.equal(h.store.rows[0]?.eventId, null);
  assert.equal(h.store.rows[0]?.state, 'unconfirmed');
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));
});

test('unclaimed history candidates block discard even when only one remains', async () => {
  const h = harness();
  const first = await previewAndSign(h);
  await submitBoundWithdrawal(h.deps(), first.submit);
  const firstRow = { event_id: 'event-1', status: 20, amount: '10', asset: 'USDT', network: 'base', created_at: h.at() };
  h.gate.history = [firstRow];
  h.gate.statuses['event-1'] = 20;
  assert.equal((await withdrawActivity(h.deps())).attempt, null);
  assert.equal(h.store.rows[0]?.state, 'succeeded');

  const second = await previewAndSign(h);
  h.gate.submit = () => { throw new Error('socket hang up'); };
  await assert.rejects(submitBoundWithdrawal(h.deps(), second.submit), code('gate_unavailable'));
  // Both sends share the same timestamp, so the first event must be excluded by ID.
  assert.equal(h.store.rows[1]?.submittedAt, T0);
  const activity = await withdrawActivity(h.deps());
  assert.equal(activity.attempt?.attemptId, second.submit.attemptId);
  assert.equal(activity.attempt?.state, 'unconfirmed');
  assert.equal(activity.attempt?.eventId, null);
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));

  // A replay response cannot bind an event ID already stored on the first attempt.
  h.gate.submit = () => ({ success: true, event_id: 'event-1' });
  assert.deepEqual(await submitBoundWithdrawal(h.deps(), second.submit), {
    attemptId: second.submit.attemptId, success: false, state: 'unconfirmed',
  });
  assert.equal(h.store.rows[1]?.eventId, null);

  const secondRow = { ...firstRow, event_id: 'event-2', created_at: h.at() };
  h.gate.history = [firstRow, { ...secondRow, event_id: 'other-event', status: 30 }, secondRow];
  h.advance(WITHDRAW_SIGN_TTL_MS + WITHDRAW_SEND_SETTLE_MS);
  const ambiguous = await withdrawActivity(h.deps());
  assert.equal(ambiguous.attempt?.state, 'unconfirmed');
  assert.equal(ambiguous.attempt?.eventId, null);
  assert.equal(ambiguous.attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), second.submit), code('withdraw_not_discardable'));
  await assert.rejects(startWithdrawPreview(h.deps(), terms()), code('withdraw_pending'));

  h.gate.history = [firstRow, secondRow];
  const singleCandidate = await withdrawActivity(h.deps());
  assert.equal(singleCandidate.attempt?.eventId, null);
  assert.equal(singleCandidate.attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), second.submit), code('withdraw_not_discardable'));

  h.gate.history = [firstRow];
  assert.equal((await withdrawActivity(h.deps())).attempt?.discardable, true);
});

test('a same-amount, same-time history row missing asset or network never settles an eventless attempt', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.gate.submit = () => ({ success: true });
  assert.equal((await submitBoundWithdrawal(h.deps(), submit)).state, 'unconfirmed');
  const record = (await h.store.findActive('user-a'))!;
  const at = Math.floor(record.submittedAt! / 1000);
  const rows = [
    { event_id: 'no-asset', status: 20, amount: '10', network: 'base', created_at: at },
    { event_id: 'no-network', status: 20, amount: '10', asset: 'USDT', created_at: at },
    { event_id: 'neither', status: 20, amount: '10', created_at: at },
    { event_id: 'empty', status: 20, amount: '10', asset: '', network: '', created_at: at },
    { event_id: 'other-network', status: 20, amount: '10', asset: 'USDT', network: 'arbitrum', created_at: at },
  ];
  for (const row of rows) assert.equal(matchesAttemptRow(row, record), false, row.event_id);
  h.gate.history = rows;
  for (const row of rows) h.gate.statuses[row.event_id] = 20;
  const view = await withdrawActivity(h.deps());
  assert.equal(view.attempt?.state, 'unconfirmed');
  assert.equal(h.store.rows[0]?.eventId, null);
  // Uses the chain alias and is case-insensitive when both are present.
  assert.equal(matchesAttemptRow({ event_id: 'ok', status: 20, token_amount: '10', token_symbol: 'usdt', chain: 'BASE', created_at: at }, record), true);
});

function withDomain(reviewed: WithdrawConfirmation, extraFields: Array<{ name: string; type: string }>, extraValues: Record<string, unknown>, more: Record<string, Array<{ name: string; type: string }>> = {}): Eip712TypedData {
  const base = withdrawTypedData(reviewed);
  return {
    ...base,
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' },
        ...extraFields,
      ],
      ...base.types,
      ...more,
    },
    domain: { ...base.domain, ...extraValues },
  };
}

test('fee, limit and timestamp fields in a declared EIP712Domain (or nested domain structs) must agree', () => {
  const reviewed = terms();
  const check = (data: Eip712TypedData) => matchesWithdrawTypedData(data, reviewed, NETWORK)
    && matchesWithdrawTypedDataExtras(data, reviewed, NETWORK, GATE_TS);
  // Standard domain fields alone are unaffected.
  assert.equal(check(withDomain(reviewed, [], {})), true);
  assert.equal(check(withDomain(reviewed, [{ name: 'fee', type: 'uint256' }], { fee: '1000000' })), true);
  assert.equal(check(withDomain(reviewed, [{ name: 'fee', type: 'uint256' }], { fee: '2000000' })), false);
  assert.equal(check(withDomain(reviewed, [{ name: 'timestamp', type: 'uint64' }], { timestamp: GATE_TS + 1 })), false);
  assert.equal(check(withDomain(reviewed, [{ name: 'max_per_day', type: 'string' }], { max_per_day: '1' })), false);
  // Nested domain struct.
  const nested = (meta: Record<string, unknown>) => withDomain(
    reviewed, [{ name: 'meta', type: 'DomainMeta' }], { meta },
    { DomainMeta: [{ name: 'fee', type: 'uint256' }, { name: 'ts', type: 'uint256' }] },
  );
  assert.equal(check(nested({ fee: '1000000', ts: GATE_TS })), true);
  assert.equal(check(nested({ fee: '3000000', ts: GATE_TS })), false);
  assert.equal(check(nested({ fee: '1000000', ts: 1 })), false);
  // A hashed domain value that does not fit its declared type cannot be checked.
  assert.equal(check(nested('oops' as unknown as Record<string, unknown>)), false);
  // The digest really does hash the declared domain field, so it must be checked.
  assert.notEqual(
    bytesToHex(hashTypedData(withDomain(reviewed, [{ name: 'fee', type: 'uint256' }], { fee: '1000000' }))),
    bytesToHex(hashTypedData(withDomain(reviewed, [{ name: 'fee', type: 'uint256' }], { fee: '2000000' }))),
  );
});

test('sign_data is refused when a signed domain fee disagrees', async () => {
  const h = harness();
  const reviewed = terms();
  const data = withDomain(reviewed, [{ name: 'fee', type: 'uint256' }], { fee: '9000000' });
  const platform = h.gate.platform;
  const deps = (): WithdrawFlowDeps => ({
    ...h.deps(),
    platform: async <T>(path: string, options?: BrokerRequestOptions) => (path === 'withdraw/sign_data'
      ? { data: `0x${Buffer.from(JSON.stringify(data), 'utf8').toString('hex')}`, timestamp: GATE_TS } as T
      : platform<T>(path, options)),
  });
  const preview = await startWithdrawPreview(deps(), reviewed);
  await assert.rejects(bindWithdrawSignData(deps(), NETWORK, reviewed, {
    attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
  }), code('gate_withdraw_terms_mismatch'));
  assert.equal((await h.store.findActive('user-a'))?.state, 'previewed');
});

test('a recognized term wrapped in a struct or array is rejected, in the domain or the message', () => {
  const reviewed = terms();
  const check = (data: Eip712TypedData) => matchesWithdrawTypedData(data, reviewed, NETWORK)
    && matchesWithdrawTypedDataExtras(data, reviewed, NETWORK, GATE_TS);
  // Domain `Fee fee` with `Fee { uint256 value }`: hashed, but `fee` would never be checked.
  const feeStruct = (value: string) => withDomain(
    reviewed, [{ name: 'fee', type: 'Fee' }], { fee: { value } }, { Fee: [{ name: 'value', type: 'uint256' }] },
  );
  assert.equal(check(feeStruct('2000000')), false);
  assert.equal(check(feeStruct('1000000')), false);
  assert.notEqual(bytesToHex(hashTypedData(feeStruct('1000000'))), bytesToHex(hashTypedData(feeStruct('2000000'))));
  // Arrays of a term are not a checkable scalar either.
  assert.equal(check(withDomain(reviewed, [{ name: 'timestamp', type: 'uint64[]' }], { timestamp: [GATE_TS] })), false);
  // The same holds for message fields named as a term.
  const base = withdrawTypedData(reviewed);
  assert.equal(check({
    ...base,
    types: { Withdraw: [...base.types.Withdraw!, { name: 'withdraw_fee', type: 'Amount' }], Amount: [{ name: 'value', type: 'uint256' }] },
    message: { ...base.message, withdraw_fee: { value: '1000000' } },
  }), false);
  assert.equal(check({
    ...base,
    types: { Withdraw: [...base.types.Withdraw!, { name: 'fee', type: 'uint256[]' }] },
    message: { ...base.message, fee: ['1000000'] },
  }), false);
  // Unknown message fields (Gate's message layout is unpublished) are still allowed.
  assert.equal(check({
    ...base,
    types: { Withdraw: [...base.types.Withdraw!, { name: 'nonce', type: 'uint256' }, { name: 'extra', type: 'Extra' }], Extra: [{ name: 'value', type: 'uint256' }] },
    message: { ...base.message, nonce: '7', extra: { value: '1' } },
  }), true);
});

test('a declared domain that hashes leaves which are neither standard domain fields nor recognized terms is rejected', () => {
  const reviewed = terms();
  const check = (data: Eip712TypedData) => matchesWithdrawTypedData(data, reviewed, NETWORK)
    && matchesWithdrawTypedDataExtras(data, reviewed, NETWORK, GATE_TS);
  assert.equal(check(withDomain(
    reviewed, [{ name: 'extra', type: 'Extra' }], { extra: { value: '1' } }, { Extra: [{ name: 'value', type: 'uint256' }] },
  )), false);
  assert.equal(check(withDomain(reviewed, [{ name: 'nonce', type: 'uint256' }], { nonce: '1' })), false);
  // A standard field name nested inside a domain struct is not a standard domain field.
  assert.equal(check(withDomain(
    reviewed, [{ name: 'meta', type: 'DomainMeta' }], { meta: { name: 'Vault' } }, { DomainMeta: [{ name: 'name', type: 'string' }] },
  )), false);
  // Standard fields (including salt and version) and recognized term scalars, at any depth, still pass.
  assert.equal(check(withDomain(
    reviewed,
    [{ name: 'version', type: 'string' }, { name: 'salt', type: 'bytes32' }, { name: 'meta', type: 'DomainMeta' }],
    { version: '1', salt: `0x${'00'.repeat(32)}`, meta: { fee: '1000000', ts: GATE_TS } },
    { DomainMeta: [{ name: 'fee', type: 'uint256' }, { name: 'ts', type: 'uint256' }] },
  )), true);
});

/** Typed data whose declared EIP712Domain is exactly `fields` (standard ones included). */
function withDomainFields(reviewed: WithdrawConfirmation, fields: Array<{ name: string; type: string }>, values: Record<string, unknown>, more: Record<string, Array<{ name: string; type: string }>> = {}): Eip712TypedData {
  const base = withdrawTypedData(reviewed);
  const { name: _name, ...domain } = base.domain as Record<string, unknown>;
  return { ...base, types: { EIP712Domain: fields, ...base.types, ...more }, domain: { ...domain, ...values } as Eip712TypedData['domain'] };
}

const CHAIN_AND_VAULT = [{ name: 'chainId', type: 'uint256' }, { name: 'verifyingContract', type: 'address' }];

test('a declared domain is checked by its type graph: standard names only as canonical scalars, no arrays, no unknown containers', () => {
  const reviewed = terms();
  const check = (data: Eip712TypedData) => matchesWithdrawTypedData(data, reviewed, NETWORK)
    && matchesWithdrawTypedDataExtras(data, reviewed, NETWORK, GATE_TS);
  const hashes = (data: Eip712TypedData) => { assert.match(bytesToHex(hashTypedData(data)), /^0x[0-9a-f]{64}$/); };

  // `uint256[] name` is not the standard `string name`, even though its leaves are named `name`.
  const arrayName = withDomainFields(reviewed, [{ name: 'name', type: 'uint256[]' }, ...CHAIN_AND_VAULT], { name: ['1', '2'] });
  hashes(arrayName);
  assert.equal(check(arrayName), false);
  assert.equal(check(withDomainFields(reviewed, [{ name: 'name', type: 'uint256[]' }, ...CHAIN_AND_VAULT], { name: [] })), false);
  // Standard names with a non-canonical scalar type or as a struct.
  assert.equal(check(withDomainFields(reviewed, [{ name: 'name', type: 'bytes32' }, ...CHAIN_AND_VAULT], { name: `0x${'00'.repeat(32)}` })), false);
  assert.equal(check(withDomainFields(reviewed, [{ name: 'salt', type: 'uint256' }, ...CHAIN_AND_VAULT], { salt: '1' })), false);
  assert.equal(check(withDomainFields(
    reviewed, [{ name: 'version', type: 'Version' }, ...CHAIN_AND_VAULT], { version: { fee: '1000000' } }, { Version: [{ name: 'fee', type: 'uint256' }] },
  )), false);

  // An empty unknown array emits no leaves but is still hashed: rejected.
  const emptyArray = withDomain(reviewed, [{ name: 'unknownTerms', type: 'uint256[]' }], { unknownTerms: [] });
  hashes(emptyArray);
  assert.equal(check(emptyArray), false);
  // An empty unknown struct likewise.
  const emptyStruct = withDomain(reviewed, [{ name: 'extra', type: 'Empty' }], { extra: {} }, { Empty: [] });
  hashes(emptyStruct);
  assert.equal(check(emptyStruct), false);
  // An array of recognized-term structs is still an array.
  assert.equal(check(withDomain(
    reviewed, [{ name: 'metas', type: 'DomainMeta[]' }], { metas: [] }, { DomainMeta: [{ name: 'fee', type: 'uint256' }] },
  )), false);

  // DomainMeta { fee, ts } scalars still pass when they agree and fail when they disagree.
  const meta = (value: Record<string, unknown>) => withDomain(
    reviewed, [{ name: 'meta', type: 'DomainMeta' }], { meta: value },
    { DomainMeta: [{ name: 'fee', type: 'uint256' }, { name: 'ts', type: 'uint256' }] },
  );
  assert.equal(check(meta({ fee: '1000000', ts: GATE_TS })), true);
  assert.equal(check(meta({ fee: '2000000', ts: GATE_TS })), false);
  assert.equal(check(meta({ fee: '1000000', ts: GATE_TS + 1 })), false);
  // The canonical standard layout still passes.
  assert.equal(check(withDomainFields(
    reviewed, [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, ...CHAIN_AND_VAULT, { name: 'salt', type: 'bytes32' }],
    { name: 'Vault', version: '1', salt: `0x${'00'.repeat(32)}` },
  )), true);
});

test('sign_data is refused (no sign token) for a declared domain with a noncanonical standard field or an empty unknown array', async () => {
  for (const data of [
    withDomainFields(terms(), [{ name: 'chainId', type: 'uint16' }, { name: 'verifyingContract', type: 'address' }], { chainId: 8453 }),
    withDomainFields(terms(), [{ name: 'name', type: 'uint256[]' }, ...CHAIN_AND_VAULT], { name: ['1'] }),
    withDomain(terms(), [{ name: 'unknownTerms', type: 'uint256[]' }], { unknownTerms: [] }),
  ]) {
    const h = harness();
    const platform = h.gate.platform;
    const deps = (): WithdrawFlowDeps => ({
      ...h.deps(),
      platform: async <T>(path: string, options?: BrokerRequestOptions) => (path === 'withdraw/sign_data'
        ? { data: `0x${Buffer.from(JSON.stringify(data), 'utf8').toString('hex')}`, timestamp: GATE_TS } as T
        : platform<T>(path, options)),
    });
    const preview = await startWithdrawPreview(deps(), terms());
    await assert.rejects(bindWithdrawSignData(deps(), NETWORK, terms(), {
      attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
    }), code('gate_withdraw_terms_mismatch'));
    const record = await h.store.findActive('user-a');
    assert.equal(record?.state, 'previewed');
    assert.equal(record?.typedDataHash, null);
    assert.equal(record?.bindingExpiresAt, null);
  }
});

test('sign_data is refused (no sign token) when a domain fee struct hides a mismatched value', async () => {
  const h = harness();
  const reviewed = terms();
  const data = withDomain(reviewed, [{ name: 'fee', type: 'Fee' }], { fee: { value: '9000000' } }, { Fee: [{ name: 'value', type: 'uint256' }] });
  const platform = h.gate.platform;
  const deps = (): WithdrawFlowDeps => ({
    ...h.deps(),
    platform: async <T>(path: string, options?: BrokerRequestOptions) => (path === 'withdraw/sign_data'
      ? { data: `0x${Buffer.from(JSON.stringify(data), 'utf8').toString('hex')}`, timestamp: GATE_TS } as T
      : platform<T>(path, options)),
  });
  const preview = await startWithdrawPreview(deps(), reviewed);
  await assert.rejects(bindWithdrawSignData(deps(), NETWORK, reviewed, {
    attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
  }), code('gate_withdraw_terms_mismatch'));
  const record = await h.store.findActive('user-a');
  assert.equal(record?.state, 'previewed');
  assert.equal(record?.typedDataHash, null);
  assert.equal(record?.bindingExpiresAt, null);
});

test('a claimed send whose Broker clock sync outlasts the binding never dispatches the POST and stays unconfirmed', async () => {
  const h = harness();
  const { bound, submit } = await previewAndSign(h);
  const admittedAt = bound.expiresAt - 1_000;
  h.advance(admittedAt - h.at());
  const fetched: string[] = [];
  let syncTakesMs = 2_000;
  const client = new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: SECRET, baseUrl: 'https://example.invalid' },
    syncClock: true,
    now: () => Math.floor(h.at() / 1000),
    fetch: async (url) => {
      fetched.push(url);
      if (url.endsWith('/api/v4/prediction/time')) {
        h.advance(syncTakesMs);
        return { ok: true, status: 200, text: async () => JSON.stringify({ server_time: h.at() }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { success: true, event_id: 'event-late' } }) };
    },
  });
  const deps = (): WithdrawFlowDeps => ({
    ...h.deps(),
    platform: <T>(path: string, options?: BrokerRequestOptions) => client.platform<T>(path, { ...options, walletAddress: WALLET }),
  });

  // Live at every handler check and at the claim; expired by the time the POST would go out.
  await assert.rejects(submitBoundWithdrawal(deps(), submit), code('withdraw_binding_expired'));
  assert.deepEqual(fetched, ['https://example.invalid/api/v4/prediction/time']);
  const record = h.store.rows[0]!;
  // Claimed, so treated as possibly sent: unconfirmed (never failed), and the settle window runs from the claim.
  assert.equal(record.state, 'unconfirmed');
  assert.equal(record.eventId, null);
  assert.equal(record.lastSendAt, admittedAt);
  assert.equal(record.submittedAt, admittedAt);
  assert.equal((await withdrawActivity(h.deps())).attempt?.discardable, false);
  await assert.rejects(discardWithdrawAttempt(h.deps(), { attemptId: 'attempt-1' }), code('withdraw_not_discardable'));

  // A later replay is refused before any Gate call: the binding has expired.
  syncTakesMs = 0;
  fetched.length = 0;
  await assert.rejects(submitBoundWithdrawal(deps(), submit), code('withdraw_binding_expired'));
  assert.deepEqual(fetched, []);
});

test('a sender whose local clock rolls back cannot POST after another worker discards its claim', async () => {
  const h = harness();
  const { bound, submit } = await previewAndSign(h);
  let localTime = h.at();
  let pauseSync!: () => void;
  const syncing = new Promise<void>((resolve) => { pauseSync = resolve; });
  let resumeSync!: () => void;
  const resume = new Promise<void>((resolve) => { resumeSync = resolve; });
  let posts = 0;
  const client = new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: SECRET, baseUrl: 'https://example.invalid' },
    syncClock: true,
    now: () => Math.floor(localTime / 1000),
    fetch: async (url) => {
      if (url.endsWith('/api/v4/prediction/time')) {
        pauseSync();
        await resume;
        return { ok: true, status: 200, text: async () => JSON.stringify({ server_time: h.at() }) };
      }
      posts++;
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { success: true, event_id: 'event-late' } }) };
    },
  });
  const sender = {
    ...h.deps(),
    now: () => localTime,
    platform: <T>(path: string, options?: BrokerRequestOptions) => client.platform<T>(path, { ...options, walletAddress: WALLET }),
  };
  const denied = assert.rejects(submitBoundWithdrawal(sender, submit), code('withdraw_binding_expired'));
  await syncing;
  try {
    assert.equal(h.store.rows[0]?.state, 'submitted');
    assert.equal(h.store.rows[0]?.lastSendAt, T0);
    h.advance(bound.expiresAt + WITHDRAW_SEND_SETTLE_MS - h.at());
    localTime = T0 - 1_000;
    assert.deepEqual(await discardWithdrawAttempt(h.deps(), submit), { attempt: null, pending: null });
  } finally {
    resumeSync();
  }
  await denied;
  assert.equal(posts, 0);
  assert.equal(h.store.rows[0]?.state, 'discarded');
  assert.equal(h.store.rows[0]?.eventId, null);

  // A pending event that appears later in Gate history still blocks a new review.
  h.gate.history = [{ event_id: 'event-late', status: 10 }];
  await assert.rejects(startWithdrawPreview(h.deps(), terms('3')), code('withdraw_pending'));
  assert.equal(h.store.rows.length, 1);
});

test('a replay replaced before dispatch by another claim in the same millisecond never POSTs', async () => {
  const h = harness();
  const { submit } = await previewAndSign(h);
  h.gate.submit = () => ({ success: true });
  await submitBoundWithdrawal(h.deps(), submit);

  let pauseReplay!: () => void;
  const paused = new Promise<void>((resolve) => { pauseReplay = resolve; });
  let resumeReplay!: () => void;
  const resume = new Promise<void>((resolve) => { resumeReplay = resolve; });
  const deps: WithdrawFlowDeps = {
    ...h.deps(),
    platform: async <T>(path: string, options?: BrokerRequestOptions) => {
      pauseReplay();
      await resume;
      return h.gate.platform<T>(path, options);
    },
  };
  const denied = assert.rejects(submitBoundWithdrawal(deps, submit), code('withdraw_binding_expired'));
  await paused;
  try {
    await submitBoundWithdrawal(h.deps(), submit);
    assert.equal(h.store.rows[0]?.lastSendAt, T0);
  } finally {
    resumeReplay();
  }
  await denied;
  assert.equal(h.gate.count('withdraw/submit'), 2);
  assert.equal(h.store.rows[0]?.state, 'unconfirmed');
});

test('a first send still live after the Broker clock sync is dispatched with a store-clock budget', async () => {
  const h = harness();
  const { bound, submit } = await previewAndSign(h);
  h.advance(bound.expiresAt - 1_000 - h.at());
  const fetched: string[] = [];
  const client = new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: SECRET, baseUrl: 'https://example.invalid' },
    syncClock: true,
    now: () => Math.floor(h.at() / 1000),
    fetch: async (url) => {
      fetched.push(url);
      if (url.endsWith('/api/v4/prediction/time')) {
        h.advance(900);
        return { ok: true, status: 200, text: async () => JSON.stringify({ server_time: h.at() }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { success: true, event_id: 'event-ok' } }) };
    },
  });
  const seen: BrokerRequestOptions[] = [];
  const deps = (): WithdrawFlowDeps => ({
    ...h.deps(),
    platform: <T>(path: string, options: BrokerRequestOptions = {}) => {
      seen.push(options);
      return client.platform<T>(path, { ...options, walletAddress: WALLET });
    },
  });
  assert.equal((await submitBoundWithdrawal(deps(), submit)).event_id, 'event-ok');
  assert.equal(fetched.length, 2);
  assert.equal(typeof seen[0]?.dispatchBudget, 'function');
});

test('a standard domain field name nested at any depth is rejected, even as a struct of agreeing terms', async () => {
  const reviewed = terms();
  const check = (data: Eip712TypedData) => matchesWithdrawTypedData(data, reviewed, NETWORK)
    && matchesWithdrawTypedDataExtras(data, reviewed, NETWORK, GATE_TS);
  const metaName = (fee: string) => withDomain(
    reviewed, [{ name: 'meta', type: 'DomainMeta' }], { meta: { name: { fee } } },
    { DomainMeta: [{ name: 'name', type: 'NameTerms' }], NameTerms: [{ name: 'fee', type: 'uint256' }] },
  );
  assert.match(bytesToHex(hashTypedData(metaName('1000000'))), /^0x[0-9a-f]{64}$/);
  assert.notEqual(bytesToHex(hashTypedData(metaName('1000000'))), bytesToHex(hashTypedData(metaName('9000000'))));
  assert.equal(check(metaName('1000000')), false);
  assert.equal(check(metaName('9000000')), false);
  // Every standard name, nested as a scalar (canonical type or not), a struct or an array.
  const nested = (field: { name: string; type: string }, value: unknown, more: Record<string, Array<{ name: string; type: string }>> = {}) => withDomain(
    reviewed, [{ name: 'meta', type: 'DomainMeta' }], { meta: { fee: '1000000', [field.name]: value } },
    { DomainMeta: [{ name: 'fee', type: 'uint256' }, field], ...more },
  );
  assert.equal(check(nested({ name: 'version', type: 'string' }, '1')), false);
  assert.equal(check(nested({ name: 'chainId', type: 'uint256' }, 8453)), false);
  assert.equal(check(nested({ name: 'verifyingContract', type: 'address' }, VAULT)), false);
  assert.equal(check(nested({ name: 'salt', type: 'bytes32' }, `0x${'00'.repeat(32)}`)), false);
  assert.equal(check(nested({ name: 'name', type: 'uint256[]' }, ['1'])), false);
  assert.equal(check(nested({ name: 'chainId', type: 'Inner' }, { ts: GATE_TS }, { Inner: [{ name: 'ts', type: 'uint256' }] })), false);
  // Two levels down.
  assert.equal(check(withDomain(
    reviewed, [{ name: 'meta', type: 'Outer' }], { meta: { inner: { name: 'Vault', fee: '1000000' } } },
    { Outer: [{ name: 'inner', type: 'Inner' }], Inner: [{ name: 'name', type: 'string' }, { name: 'fee', type: 'uint256' }] },
  )), false);
  // DomainMeta { fee, ts } and nested-only term structs still pass or fail on their values.
  const meta = (value: Record<string, unknown>) => withDomain(
    reviewed, [{ name: 'meta', type: 'DomainMeta' }], { meta: value },
    { DomainMeta: [{ name: 'fee', type: 'uint256' }, { name: 'ts', type: 'uint256' }] },
  );
  assert.equal(check(meta({ fee: '1000000', ts: GATE_TS })), true);
  assert.equal(check(meta({ fee: '2000000', ts: GATE_TS })), false);
  // Unknown message leaves (and message fields named like standard domain fields) stay allowed.
  const base = withdrawTypedData(reviewed);
  assert.equal(check({
    ...base,
    types: { Withdraw: [...base.types.Withdraw!, { name: 'info', type: 'Info' }], Info: [{ name: 'name', type: 'string' }, { name: 'nonce', type: 'uint256' }] },
    message: { ...base.message, info: { name: 'x', nonce: '1' } },
  }), true);

  // And sign_data with `meta.name` as a struct holding a matching fee mints no sign token.
  const h = harness();
  const data = metaName('1000000');
  const platform = h.gate.platform;
  const deps = (): WithdrawFlowDeps => ({
    ...h.deps(),
    platform: async <T>(path: string, options?: BrokerRequestOptions) => (path === 'withdraw/sign_data'
      ? { data: `0x${Buffer.from(JSON.stringify(data), 'utf8').toString('hex')}`, timestamp: GATE_TS } as T
      : platform<T>(path, options)),
  });
  const preview = await startWithdrawPreview(deps(), reviewed);
  await assert.rejects(bindWithdrawSignData(deps(), NETWORK, reviewed, {
    attemptId: preview.attemptId, confirm: true, confirmation: preview.confirmation, previewToken: preview.previewToken,
  }), code('gate_withdraw_terms_mismatch'));
  const record = await h.store.findActive('user-a');
  assert.equal(record?.state, 'previewed');
  assert.equal(record?.typedDataHash, null);
  assert.equal(record?.bindingExpiresAt, null);
});

test('the Prisma send claim locks the row, then compares and stamps with one post-lock clock_timestamp() sample', async () => {
  // No PostgreSQL in this suite: check the production store's SQL shape instead.
  const { readFileSync, existsSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const file = resolve(process.cwd(), '../../apps/web/src/lib/gate/withdrawAttempts.ts');
  assert.ok(existsSync(file), 'production withdrawal store present');
  const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const body = code.slice(code.indexOf('async function clockGuardedUpdate'), code.indexOf('export const gateWithdrawAttemptStore'));
  // Transaction-start or statement-start clocks predate a lock wait.
  for (const stale of [/CURRENT_TIMESTAMP/i, /\bnow\(\)/i, /statement_timestamp/i, /transaction_timestamp/i, /LOCALTIMESTAMP/i]) {
    assert.doesNotMatch(code, stale);
  }
  // Exactly one wall-clock sample, used by the single UPDATE.
  assert.equal(code.match(/clock_timestamp\(\)/g)?.length, 1);
  assert.match(code, /DB_WALL_CLOCK_SAMPLE = Prisma\.sql`SELECT date_trunc\('milliseconds', clock_timestamp\(\) AT TIME ZONE 'UTC'\) AS "at"`/);
  // Row lock, then the sampled compare-and-stamp, in one transaction.
  assert.match(body, /prisma\.\$transaction\(async \(tx\) =>/);
  const lock = body.indexOf('FOR UPDATE');
  const update = body.search(/WITH sample AS \(\$\{DB_WALL_CLOCK_SAMPLE\}\)\s+UPDATE "GateWithdrawalAttempt" SET \$\{Prisma\.join\(sets\)\}\s+FROM sample/);
  assert.ok(lock > 0 && update > lock, 'locks the row before sampling the clock');
  assert.match(body, /const at = Prisma\.sql`sample\."at"`/);
  for (const use of [
    /"updatedAt" = \$\{at\}/, /"lastSendAt" = \$\{at\}/, /"submittedAt" = \$\{at\}/,
    /"bindingExpiresAt" > \$\{at\}/, /COALESCE\("lastSendAt", "submittedAt"\) <= \$\{at\} - /,
  ]) {
    assert.match(body, use);
  }
  // No other UPDATE reaches the clock-guarded columns outside that statement.
  assert.equal(body.match(/UPDATE "GateWithdrawalAttempt"/g)?.length, 1);
  assert.match(body, /RETURNING "GateWithdrawalAttempt"\.\*, "GateWithdrawalAttempt"\.xmin::text AS "sendClaim"/);
  const dispatch = code.slice(code.indexOf('async sendDispatchBudget'), code.indexOf('async findActive'));
  assert.match(dispatch, /"activeUserId" = \$\{id\}/);
  assert.match(dispatch, /"state" IN \('submitted', 'unconfirmed'\) AND "eventId" IS NULL/);
  assert.match(dispatch, /xmin::text = \$\{claim\}\s+FOR UPDATE[\s\S]+DB_WALL_CLOCK_SAMPLE/);
});
