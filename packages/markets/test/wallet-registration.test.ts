// Gate wallet registration, wallet resolution and account requests.
// Run with `pnpm --filter @backspace/markets test` (Node >= 18, CommonJS build).
//
// Signature fixtures were produced once with ethers v5 `Wallet.signMessage`
// (an independent secp256k1 / keccak implementation) using the well-known
// public Hardhat development keys #0 and #1. They hold no funds and are not
// secrets. Never call live Gate from these tests: every request goes through
// an injected fetch.

import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';

import {
  GateAccountError,
  GateBrokerClient,
  accountRequest,
  completeRegistration,
  hashPersonalMessage,
  bytesToHex,
  recoverPersonalSignAddress,
  refreshRegistration,
  registrationChallenge,
  resolveRegisteredWallet,
  splitSignature,
  verifyPersonalSign,
  type GateAccountRecord,
  type GateAccountStore,
  type GateReserveResult,
  type GateReleaseGuard,
  REGISTRATION_IN_FLIGHT_SECONDS,
  BROKER_REQUEST_TIMEOUT_MS,
} from '../src/server';

const ADDRESS_0 = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const ADDRESS_0_CHECKSUM = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const ADDRESS_1 = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const MESSAGE = 'Welcome to DexBuilder\nAddress: 0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266\nTimestamp: 1700000000';
const MESSAGE_DIGEST = '0xedfa4628df94bca0a617c46affa53af801d16c18ce60c77ad2732f02930ea7ed';
const SIG_BY_0 = '0xfeb6db434fd3d5a74d97ce803bb7fb64e065ccf907919f05307e2a27f3ae0da0147b6c32ddc33ad142fa238909b974488f6d05c83ba62d0fe44fb1920ab52fbe1b';
const SIG_BY_1 = '0xa1836ca02a951c6db7222682356a5a6ce7d665060d78e60e36017bbdd0d63b5d693ea2d0729ba6347a924d5137a4c23dcbdc59cbc7797f696a0333f83cba46e21c';
const TS = 1700000000;

// ---------------------------------------------------------------------------
// EIP-191
// ---------------------------------------------------------------------------

test('personal_sign digest matches the EIP-191 reference', () => {
  assert.equal(bytesToHex(hashPersonalMessage(MESSAGE)), MESSAGE_DIGEST);
});

test('recovers the signer of a personal_sign signature', () => {
  assert.equal(recoverPersonalSignAddress(MESSAGE, SIG_BY_0), ADDRESS_0);
  assert.equal(recoverPersonalSignAddress(MESSAGE, SIG_BY_1), ADDRESS_1);
  assert.equal(verifyPersonalSign(MESSAGE, SIG_BY_0, ADDRESS_0_CHECKSUM), true);
});

test('rejects a signature from a different wallet, a changed message, or malformed input', () => {
  assert.equal(verifyPersonalSign(MESSAGE, SIG_BY_1, ADDRESS_0), false);
  assert.equal(verifyPersonalSign(`${MESSAGE} `, SIG_BY_0, ADDRESS_0), false);
  assert.equal(verifyPersonalSign(MESSAGE, SIG_BY_0.slice(0, -2), ADDRESS_0), false);
  assert.equal(verifyPersonalSign(MESSAGE, `${SIG_BY_0.slice(0, -2)}05`, ADDRESS_0), false);
  assert.equal(verifyPersonalSign(MESSAGE, 'not-hex', ADDRESS_0), false);
  assert.equal(verifyPersonalSign(MESSAGE, SIG_BY_0, 'not-an-address'), false);
});

test('splitSignature normalizes v to 27/28', () => {
  const split = splitSignature(SIG_BY_0);
  assert.ok(split);
  assert.equal(split.v, 27);
  assert.equal(split.r, SIG_BY_0.slice(0, 66));
  assert.equal(split.s, `0x${SIG_BY_0.slice(66, 130)}`);
  const zeroV = splitSignature(`${SIG_BY_0.slice(0, -2)}00`);
  assert.equal(zeroV && zeroV.v, 27);
  // v = 0 form still recovers the same signer.
  assert.equal(recoverPersonalSignAddress(MESSAGE, `${SIG_BY_0.slice(0, -2)}00`), ADDRESS_0);
});

// ---------------------------------------------------------------------------
// Fixtures: in-memory store and a scripted Gate
// ---------------------------------------------------------------------------

class MemoryStore implements GateAccountStore {
  rows = new Map<string, GateAccountRecord>();

  clock = TS * 1000;

  async registrationClock() {
    return this.clock;
  }

  async findByAuthId(authId: string): Promise<GateAccountRecord | null> {
    const row = this.rows.get(authId);
    return row ? { ...row, registerToken: this.tokens.get(authId) ?? null } : null;
  }

  async ownerOfAddress(_chain: 'evm', address: string) {
    for (const [authId, row] of this.rows) if (row.address === address) return authId;
    return null;
  }

  /** Committed store operations, in order (each models its own short transaction). */
  log: string[] = [];

  tokens = new Map<string, string>();

  async reserve(authId: string, chain: 'evm', address: string, token = 'test') {
    const owner = [...this.rows].find(([, row]) => row.address === address)?.[0];
    const existing = this.rows.get(authId);
    if ((owner && owner !== authId) || (existing && existing.address !== address)) {
      throw new GateAccountError(409, 'gate_wallet_conflict', 'Wallet conflict');
    }
    const at = this.clock;
    const pending = existing?.registerPendingUntil?.getTime() ?? 0;
    const open = pending > at;
    if (open && this.tokens.has(authId)) {
      this.log.push(`busy ${address}`);
      return null;
    }
    const until = new Date(Math.max(pending, at + REGISTRATION_IN_FLIGHT_SECONDS * 1000));
    const base = existing || { ...registeredRow(address), chain, gateUserId: null, brokerUid: null, registeredAt: null, resolvedAt: null, active: false };
    this.rows.set(authId, { ...base, registerPendingUntil: until });
    this.tokens.set(authId, token);
    this.log.push(`reserve ${address}`);
    return { inherited: open, until };
  }

  async registerDispatchBudget(authId: string, _chain: 'evm', address: string, token: string, registered: boolean) {
    const row = this.rows.get(authId);
    if (row?.address !== address || this.tokens.get(authId) !== token || Boolean(row.registeredAt) !== registered
      || !row.registerPendingUntil) return null;
    return row.registerPendingUntil.getTime() - this.clock - 2 * BROKER_REQUEST_TIMEOUT_MS;
  }

  async finishRegister(authId: string, _chain: 'evm', address: string, token: string, settled = true) {
    const existing = this.rows.get(authId);
    if (existing?.address === address && this.tokens.get(authId) === token) {
      if (settled) this.rows.set(authId, { ...existing, registerPendingUntil: null });
      this.tokens.delete(authId);
      this.log.push(`finish ${address}${settled ? '' : ' (open)'}`);
    }
  }

  async release(authId: string, _chain: 'evm', address: string, guard: GateReleaseGuard) {
    const existing = this.rows.get(authId);
    if (existing?.address !== address || existing.registeredAt) return false;
    const token = this.tokens.get(authId) ?? null;
    if ('token' in guard) {
      if (token !== guard.token) return false;
    } else {
      const { registerToken, registerPendingUntil } = guard.generation;
      const pending = existing.registerPendingUntil ?? null;
      if (token !== registerToken) return false;
      if ((pending ? pending.getTime() : null) !== (registerPendingUntil ? registerPendingUntil.getTime() : null)) return false;
      if (pending && pending.getTime() > this.clock) return false;
    }
    this.rows.delete(authId);
    this.tokens.delete(authId);
    this.log.push(`release ${address}`);
    return true;
  }

  async save(authId: string, record: GateAccountRecord) {
    const { registerPendingUntil: _pending, registerToken: _token, ...data } = record;
    const pending = this.rows.get(authId)?.registerPendingUntil ?? null;
    const saved = { ...data, registerPendingUntil: pending };
    this.rows.set(authId, saved);
    this.log.push(`save ${record.address}`);
    return saved;
  }
}

type Call = { url: URL; method: string; headers: Record<string, string>; body?: string };

function gate(routes: Record<string, (call: Call) => { status?: number; body: unknown }>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => {
    const call = { url: new URL(url), method: init.method, headers: init.headers, body: init.body };
    calls.push(call);
    const route = routes[`${init.method} ${call.url.pathname}`];
    if (!route) throw new Error(`unexpected ${init.method} ${call.url.pathname}`);
    const result = route(call);
    const status = result.status || 200;
    return { ok: status < 400, status, text: async () => JSON.stringify(result.body) };
  };
  const client = () => new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => TS,
    fetch,
  });
  return { calls, client };
}

const registeredRow = (address = ADDRESS_0): GateAccountRecord => ({
  chain: 'evm', address, gateUserId: 'u-1', brokerUid: '42', projectId: 'p-1',
  registeredAt: new Date(TS * 1000), resolvedAt: new Date(TS * 1000), active: true, signerProvider: 'cdp',
});

const ok = (data: unknown) => ({ body: { code: 0, message: 'success', data } });

// ---------------------------------------------------------------------------
// resolveRegisteredWallet + accountRequest
// ---------------------------------------------------------------------------

test('resolveRegisteredWallet returns the persisted lowercase address only for active registrations', async () => {
  const store = new MemoryStore();
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), null);
  await store.save('did:privy:a', { ...registeredRow(), address: ADDRESS_0_CHECKSUM });
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), ADDRESS_0);
  await store.save('did:privy:a', { ...registeredRow(), active: false });
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), null);
  await store.save('did:privy:a', { ...registeredRow(), registeredAt: null });
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), null);
  assert.equal(await resolveRegisteredWallet(store, ''), null);
});

test('accountRequest: 503 without Broker keys, 409 gate_registration_required when unregistered', async () => {
  const store = new MemoryStore();
  const { calls, client } = gate({});
  await assert.rejects(
    accountRequest({ store, configured: () => false, client }, 'did:privy:a', 'prediction', 'assets'),
    (error: unknown) => error instanceof GateAccountError && error.status === 503 && error.code === 'gate_broker_not_configured',
  );
  await assert.rejects(
    accountRequest({ store, configured: () => true, client }, 'did:privy:a', 'prediction', 'assets'),
    (error: unknown) => error instanceof GateAccountError && error.status === 409 && error.code === 'gate_registration_required',
  );
  assert.equal(calls.length, 0, 'Gate is never called for an unregistered user');
});

test('accountRequest sends the registered wallet header for a registered user', async () => {
  const store = new MemoryStore();
  await store.save('did:privy:a', registeredRow());
  const { calls, client } = gate({ 'GET /api/v4/broker/prediction/assets': () => ({ body: { fund_total: '10' } }) });
  const assets = await accountRequest<{ fund_total: string }>({ store, configured: () => true, client }, 'did:privy:a', 'prediction', 'assets');
  assert.equal(assets.fund_total, '10');
  assert.equal(calls[0]?.headers['X-User-Wallet-Address'], ADDRESS_0);
});

test('accountRequest maps Gate failures to fixed client-safe errors', async () => {
  const store = new MemoryStore();
  await store.save('did:privy:a', registeredRow());
  const leak = 'SIGN=deadbeef';
  const { client } = gate({
    'GET /api/v4/broker/prediction/assets': () => ({ status: 403, body: { label: leak, message: leak } }),
    'GET /api/v4/broker/prediction/orders': () => ({ status: 409, body: { label: 'USER_NOT_FOUND' } }),
    'GET /api/v4/broker/prediction/positions': () => ({ status: 400, body: { label: 'BALANCE_NOT_ENOUGH', message: leak } }),
  });
  await assert.rejects(accountRequest({ store, configured: () => true, client }, 'did:privy:a', 'prediction', 'assets'), (error: unknown) => {
    const e = error as GateAccountError;
    assert.equal(e.code, 'gate_broker_rejected');
    assert.ok(!e.message.includes('SIGN'));
    return true;
  });
  await assert.rejects(accountRequest({ store, configured: () => true, client }, 'did:privy:a', 'prediction', 'orders'), { status: 422, code: 'gate_rejected' });
  await assert.rejects(accountRequest({ store, configured: () => true, client }, 'did:privy:a', 'prediction', 'positions'), (error: unknown) => {
    const e = error as GateAccountError;
    assert.equal(e.code, 'gate_balance_not_enough');
    assert.equal(e.message, 'Insufficient balance on Gate for this order.');
    return true;
  });
});

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

const REGISTERED = { registered: true, broker_id: 'b', user_id: 'u-1', broker_uid: 42, activite: true };
const UNREGISTERED = { registered: false, broker_id: 'b' };

type ResolveReply = unknown | ((address: string) => { status?: number; body: unknown });

function registrationGate(resolveData: ResolveReply = REGISTERED, register: () => { status?: number; body: unknown } = () => ok({ user_id: 'u-1', broker_uid: 42, created: true, bound: true, project_id: 'p-1', bound_at: TS * 1000 })) {
  return gate({
    'GET /api/v4/dexbuilder/users/sign-message': () => ok({ message: MESSAGE, timestamp: TS }),
    'POST /api/v4/dexbuilder/users/register': register,
    'GET /api/v4/dexbuilder/users/resolve': (call) => (typeof resolveData === 'function'
      ? (resolveData as (address: string) => { status?: number; body: unknown })(call.url.searchParams.get('address') || '')
      : ok(resolveData)),
  });
}

/** Resolve reports only `registered` addresses as registered. */
const resolveOnly = (...registered: string[]) => (address: string) => ok(registered.includes(address) ? REGISTERED : UNREGISTERED);

test('challenge asks Gate for the evm sign-message of the lowercased address', async () => {
  const store = new MemoryStore();
  const { calls, client } = registrationGate();
  const challenge = await registrationChallenge({ store, configured: () => true, client }, 'did:privy:a', ADDRESS_0_CHECKSUM);
  assert.deepEqual(challenge, { chain: 'evm', address: ADDRESS_0, message: MESSAGE, timestamp: TS });
  assert.equal(calls[0]?.url.search, `?chain=evm&address=${ADDRESS_0}`);
});

test('registration verifies the signature, registers with an Idempotency-Key, resolves, then persists', async () => {
  const store = new MemoryStore();
  const { calls, client } = registrationGate();
  const record = await completeRegistration({ store, configured: () => true, client, now: () => TS + 30 }, 'did:privy:a', {
    address: ADDRESS_0_CHECKSUM, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  });
  assert.equal(record.address, ADDRESS_0);
  assert.equal(record.gateUserId, 'u-1');
  assert.equal(record.brokerUid, '42');
  assert.equal(record.projectId, 'p-1');
  assert.equal(record.active, true);
  assert.equal(record.signerProvider, 'cdp');
  const register = calls.find((call) => call.url.pathname.endsWith('/users/register'));
  assert.ok(register);
  assert.ok((register.headers['Idempotency-Key'] || '').length > 0);
  assert.deepEqual(JSON.parse(register.body || '{}'), { chain: 'evm', address: ADDRESS_0, sign: SIG_BY_0, timestamp: TS });
  assert.ok(calls.some((call) => call.url.pathname.endsWith('/users/resolve')));
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), ADDRESS_0);
});

test('registration rejects a signature that does not recover to the claimed address, before calling Gate', async () => {
  const store = new MemoryStore();
  const { calls, client } = registrationGate();
  await assert.rejects(
    completeRegistration({ store, configured: () => true, client, now: () => TS }, 'did:privy:a', {
      address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_1, timestamp: TS,
    }),
    (error: unknown) => error instanceof GateAccountError && error.status === 400 && error.code === 'gate_signature_mismatch',
  );
  assert.equal(calls.length, 0);
  assert.equal(store.rows.size, 0);
});

test('registration rejects stale signing messages', async () => {
  const store = new MemoryStore();
  const { calls, client } = registrationGate();
  await assert.rejects(
    completeRegistration({ store, configured: () => true, client, now: () => TS + 3600 }, 'did:privy:a', {
      address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
    }),
    (error: unknown) => error instanceof GateAccountError && error.code === 'gate_signing_message_expired',
  );
  assert.equal(calls.length, 0);
});

test('a wallet linked to another Backspace user cannot be registered again', async () => {
  const store = new MemoryStore();
  await store.save('did:privy:other', registeredRow());
  const { calls, client } = registrationGate();
  await assert.rejects(
    completeRegistration({ store, configured: () => true, client, now: () => TS }, 'did:privy:a', {
      address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
    }),
    (error: unknown) => error instanceof GateAccountError && error.status === 409 && error.code === 'gate_wallet_in_use',
  );
  assert.equal(calls.length, 0);
});

test('unconfirmed registration keeps its reservation and can retry the same wallet', async () => {
  const store = new MemoryStore();
  const { client } = registrationGate({ registered: false, broker_id: 'b' });
  await assert.rejects(
    completeRegistration({ store, configured: () => true, client, now: () => TS }, 'did:privy:a', {
      address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
    }),
    (error: unknown) => error instanceof GateAccountError && error.code === 'gate_registration_unconfirmed',
  );
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'did:privy:a');
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), null);
  const retry = registrationGate();
  await completeRegistration({ store, configured: () => true, client: retry.client, now: () => TS }, 'did:privy:a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  });
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), ADDRESS_0);
});

test('an already-registered wallet re-registers (Gate re-verifies) and keeps its first registeredAt', async () => {
  const store = new MemoryStore();
  const first = new Date((TS - 86400) * 1000);
  await store.save('did:privy:a', { ...registeredRow(), registeredAt: first, active: false });
  const { calls, client } = registrationGate();
  const record = await completeRegistration({ store, configured: () => true, client, now: () => TS }, 'did:privy:a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  });
  assert.ok(calls.some((call) => call.url.pathname.endsWith('/users/register')));
  assert.equal(record.registeredAt && record.registeredAt.getTime(), first.getTime());
  assert.equal(record.active, true);
});

test('refreshRegistration deactivates a mapping Gate no longer reports as registered', async () => {
  const store = new MemoryStore();
  await store.save('did:privy:a', registeredRow());
  const { client } = registrationGate({ registered: false, broker_id: 'b' });
  const record = await refreshRegistration({ store, configured: () => true, client, now: () => TS }, 'did:privy:a');
  assert.equal(record && record.active, false);
  assert.equal(await resolveRegisteredWallet(store, 'did:privy:a'), null);
});

test('Gate registration rejections surface as a fixed registration error', async () => {
  const store = new MemoryStore();
  const { client } = gate({
    'POST /api/v4/dexbuilder/users/register': () => ({ status: 400, body: { label: 'SOMETHING_NEW', message: 'raw upstream text' } }),
    'GET /api/v4/dexbuilder/users/resolve': () => ok(UNREGISTERED),
  });
  await assert.rejects(
    completeRegistration({ store, configured: () => true, client, now: () => TS }, 'did:privy:a', {
      address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
    }),
    (error: unknown) => {
      const e = error as GateAccountError;
      assert.equal(e.code, 'gate_registration_rejected');
      assert.ok(!e.message.includes('raw upstream'));
      return true;
    },
  );
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
  const retry = registrationGate();
  const record = await completeRegistration({ store, configured: () => true, client: retry.client, now: () => TS }, 'did:privy:a', {
    address: ADDRESS_1, message: MESSAGE, signature: SIG_BY_1, timestamp: TS,
  });
  assert.equal(record.address, ADDRESS_1);
});

test('a new challenge releases an old incomplete address without reserving an unsigned wallet', async () => {
  const store = new MemoryStore();
  const { client } = registrationGate(resolveOnly());
  const deps = { store, configured: () => true, client, now: () => TS };
  await store.reserve('a', 'evm', ADDRESS_0);
  store.clock += REGISTRATION_IN_FLIGHT_SECONDS * 1000;
  await assert.rejects(registrationChallenge(deps, 'b', ADDRESS_0), { code: 'gate_wallet_in_use' });
  await registrationChallenge(deps, 'a', ADDRESS_1);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_1), null);
  await store.save('a', registeredRow(ADDRESS_0));
  await assert.rejects(registrationChallenge(deps, 'a', ADDRESS_1), { code: 'gate_wallet_already_bound' });
  await store.release('a', 'evm', ADDRESS_0, { generation: { registerToken: null, registerPendingUntil: null } });
  assert.equal(await resolveRegisteredWallet(store, 'a'), ADDRESS_0);
});

test('ambiguous registration failure preserves the reservation and a new verified wallet can replace it', async () => {
  const store = new MemoryStore();
  const { client } = gate({
    'POST /api/v4/dexbuilder/users/register': () => ({ status: 502, body: {} }),
    'GET /api/v4/dexbuilder/users/resolve': () => ok(UNREGISTERED),
  });
  const deps = { store, configured: () => true, client, now: () => TS };
  const input = { address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS };
  await assert.rejects(completeRegistration(deps, 'a', input), { code: 'gate_unavailable' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  await assert.rejects(completeRegistration(deps, 'b', input), { code: 'gate_wallet_in_use' });
  // Gate confirms ADDRESS_0 is not registered, but the register may still be in flight.
  const retry = registrationGate(resolveOnly(ADDRESS_1));
  const switchInput = { ...input, address: ADDRESS_1, signature: SIG_BY_1 };
  await assert.rejects(completeRegistration({ ...deps, client: retry.client, now: () => TS + 5 }, 'a', switchInput), { code: 'gate_registration_in_progress' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  // Once the in-flight window lapses, a verified new wallet may replace it.
  store.clock += (REGISTRATION_IN_FLIGHT_SECONDS + 1) * 1000;
  await completeRegistration({ ...deps, client: retry.client, now: () => TS + REGISTRATION_IN_FLIGHT_SECONDS + 1 }, 'a', switchInput);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
  assert.equal(await resolveRegisteredWallet(store, 'a'), ADDRESS_1);
  await assert.rejects(completeRegistration(deps, 'a', input), { code: 'gate_wallet_already_bound' });
});

test('a concurrent binding conflict stops registration before the Gate request', async () => {
  class ConflictingStore extends MemoryStore {
    async reserve(): Promise<GateReserveResult | null> {
      throw new GateAccountError(409, 'gate_wallet_conflict', 'A different trading wallet is already linked.');
    }
  }
  const store = new ConflictingStore();
  const { calls, client } = gate({});
  await assert.rejects(
    completeRegistration({ store, configured: () => true, client, now: () => TS }, 'did:privy:a', {
      address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
    }),
    (error: unknown) => error instanceof GateAccountError && error.code === 'gate_wallet_conflict',
  );
  assert.equal(calls.length, 0);
});

test('a lost register success keeps the first wallet when a different wallet is challenged or registered', async () => {
  const store = new MemoryStore();
  // The first register reached Gate but the response was lost, and resolve was not reachable yet.
  const unreachable = gate({
    'POST /api/v4/dexbuilder/users/register': () => ({ status: 504, body: {} }),
    'GET /api/v4/dexbuilder/users/resolve': () => ({ status: 503, body: {} }),
  });
  const input = { address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS };
  await assert.rejects(completeRegistration({ store, configured: () => true, client: unreachable.client, now: () => TS }, 'a', input), { code: 'gate_unavailable' });
  assert.equal(store.rows.get('a')?.registeredAt, null);

  // Gate now reports ADDRESS_0 as registered. Switching wallets persists it and refuses.
  const later = registrationGate(resolveOnly(ADDRESS_0));
  const deps = { store, configured: () => true, client: later.client, now: () => TS + 5 };
  await assert.rejects(registrationChallenge(deps, 'a', ADDRESS_1), { code: 'gate_wallet_already_bound' });
  assert.ok(!later.calls.some((call) => call.url.pathname.endsWith('/users/sign-message')));
  assert.equal(await resolveRegisteredWallet(store, 'a'), ADDRESS_0);
  assert.equal(store.rows.get('a')?.gateUserId, 'u-1');
  await assert.rejects(completeRegistration(deps, 'a', { ...input, address: ADDRESS_1, signature: SIG_BY_1 }), { code: 'gate_wallet_already_bound' });
  assert.ok(!later.calls.some((call) => call.url.pathname.endsWith('/users/register')));
  assert.equal(await resolveRegisteredWallet(store, 'a'), ADDRESS_0);
});

test('register 409 still resolves and persists a registration Gate already completed', async () => {
  const store = new MemoryStore();
  const { calls, client } = registrationGate(REGISTERED, () => ({ status: 409, body: { label: 'SOMETHING_NEW' } }));
  const record = await completeRegistration({ store, configured: () => true, client, now: () => TS }, 'a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  });
  assert.ok(calls.some((call) => call.url.pathname.endsWith('/users/resolve')));
  assert.equal(record.address, ADDRESS_0);
  assert.equal(record.gateUserId, 'u-1');
  assert.ok(record.registeredAt);
  assert.equal(await resolveRegisteredWallet(store, 'a'), ADDRESS_0);
});

test('register 409 that Gate does not confirm fails and keeps the reservation', async () => {
  const store = new MemoryStore();
  const { client } = registrationGate(UNREGISTERED, () => ({ status: 409, body: {} }));
  await assert.rejects(completeRegistration({ store, configured: () => true, client, now: () => TS }, 'a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  }), { code: 'gate_registration_rejected' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  assert.equal(await resolveRegisteredWallet(store, 'a'), null);
});

test('a failed or unreadable resolve never releases a reservation or switches wallets', async () => {
  for (const reply of [() => ({ status: 502, body: {} }), () => ok({ broker_id: 'b' })]) {
    const store = new MemoryStore();
    await store.reserve('a', 'evm', ADDRESS_0);
    store.clock += REGISTRATION_IN_FLIGHT_SECONDS * 1000;
    const { calls, client } = registrationGate(reply);
    const deps = { store, configured: () => true, client, now: () => TS };
    await assert.rejects(registrationChallenge(deps, 'a', ADDRESS_1), { code: 'gate_registration_unconfirmed' });
    await assert.rejects(completeRegistration(deps, 'a', {
      address: ADDRESS_1, message: MESSAGE, signature: SIG_BY_1, timestamp: TS,
    }), { code: 'gate_registration_unconfirmed' });
    assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
    assert.equal(await store.ownerOfAddress('evm', ADDRESS_1), null);
    assert.ok(!calls.some((call) => call.url.pathname.endsWith('/users/register') || call.url.pathname.endsWith('/users/sign-message')));
  }
});

test('the store refuses to overwrite a different incomplete reservation', async () => {
  const store = new MemoryStore();
  await store.reserve('a', 'evm', ADDRESS_0);
  await assert.rejects(store.reserve('a', 'evm', ADDRESS_1), { code: 'gate_wallet_conflict' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
});

test('the reservation is committed before users/register, and a lost write after Gate accepts keeps the first wallet', async () => {
  // The DB write after Gate accepted the register is lost (crash, timeout, failed commit).
  class LostSaveStore extends MemoryStore {
    failSave = true;

    async save(authId: string, record: GateAccountRecord) {
      if (this.failSave) throw new Error('connection reset');
      return super.save(authId, record);
    }
  }
  const store = new LostSaveStore();
  let reservedAtRegister: GateAccountRecord | null = null;
  const first = registrationGate(REGISTERED, () => {
    reservedAtRegister = store.rows.get('a') || null;
    return ok({ user_id: 'u-1', broker_uid: '42' });
  });
  const input = { address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS };
  await assert.rejects(completeRegistration({ store, configured: () => true, client: first.client, now: () => TS }, 'a', input));
  // Gate saw the register only after the reservation and its in-flight marker were committed.
  assert.equal(reservedAtRegister!.address, ADDRESS_0);
  assert.equal(reservedAtRegister!.registerPendingUntil?.getTime(), (TS + REGISTRATION_IN_FLIGHT_SECONDS) * 1000);
  // The request hands back its token but keeps the window open: Gate's outcome is not settled.
  assert.deepEqual(store.log, [`reserve ${ADDRESS_0}`, `finish ${ADDRESS_0} (open)`]);
  // The reservation and marker survive the lost write.
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  assert.ok(store.rows.get('a')?.registerPendingUntil);

  // A different wallet cannot be challenged: Gate reports the first registered, so it is bound.
  store.failSave = false;
  const later = registrationGate(resolveOnly(ADDRESS_0));
  const deps = { store, configured: () => true, client: later.client, now: () => TS + REGISTRATION_IN_FLIGHT_SECONDS + 30 };
  await assert.rejects(registrationChallenge(deps, 'a', ADDRESS_1), { code: 'gate_wallet_already_bound' });
  assert.ok(!later.calls.some((call) => call.url.pathname.endsWith('/users/sign-message')));
  assert.equal(await resolveRegisteredWallet(store, 'a'), ADDRESS_0);
});

test('a wallet switch is refused while a register may still be in flight, even if resolve says unregistered', async () => {
  const store = new MemoryStore();
  let releaseRegister: (() => void) | null = null;
  let registerStarted: () => void = () => undefined;
  const started = new Promise<void>((resolve) => { registerStarted = resolve; });
  const calls: string[] = [];
  const client = () => new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => TS,
    fetch: async (url: string) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path.endsWith('/users/register')) {
        registerStarted();
        await new Promise<void>((resolve) => { releaseRegister = resolve; });
        return { ok: false, status: 504, text: async () => '{}' };
      }
      if (path.endsWith('/users/resolve')) return { ok: true, status: 200, text: async () => JSON.stringify(ok(UNREGISTERED).body) };
      if (path.endsWith('/users/sign-message')) return { ok: true, status: 200, text: async () => JSON.stringify(ok({ message: MESSAGE, timestamp: TS }).body) };
      throw new Error(`unexpected ${path}`);
    },
  });
  const deps = { store, configured: () => true, client, now: () => TS };
  const inFlight = completeRegistration(deps, 'a', { address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS });
  await started;

  // Another device switches wallets while the first register has no answer yet.
  await assert.rejects(registrationChallenge(deps, 'a', ADDRESS_1), { code: 'gate_registration_in_progress' });
  await assert.rejects(completeRegistration(deps, 'a', { address: ADDRESS_1, message: MESSAGE, signature: SIG_BY_1, timestamp: TS }), { code: 'gate_registration_in_progress' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  assert.equal(calls.filter((path) => path.endsWith('/users/register')).length, 1);
  assert.ok(!calls.some((path) => path.endsWith('/users/sign-message')));

  // The register's outcome stays unknown (504): the marker is kept until it lapses.
  releaseRegister!();
  await assert.rejects(inFlight, { code: 'gate_unavailable' });
  await assert.rejects(registrationChallenge({ ...deps, now: () => TS + REGISTRATION_IN_FLIGHT_SECONDS - 1 }, 'a', ADDRESS_1), { code: 'gate_registration_in_progress' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  // After it lapses with Gate confirming "not registered", the old reservation may be released.
  store.clock += (REGISTRATION_IN_FLIGHT_SECONDS + 1) * 1000;
  await registrationChallenge({ ...deps, now: () => TS + REGISTRATION_IN_FLIGHT_SECONDS + 1 }, 'a', ADDRESS_1);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
});

test('release re-checks the in-flight marker atomically', async () => {
  const store = new MemoryStore();
  const until = new Date((TS + 60) * 1000);
  await store.reserve('a', 'evm', ADDRESS_0, 't1');
  const held = { generation: { registerToken: 't1', registerPendingUntil: until } };
  assert.equal(await store.release('a', 'evm', ADDRESS_0, held), false);
  await store.finishRegister('a', 'evm', ADDRESS_0, 'other-token');
  assert.equal(await store.release('a', 'evm', ADDRESS_0, held), false);
  await store.finishRegister('a', 'evm', ADDRESS_0, 't1');
  const settled = { generation: { registerToken: null, registerPendingUntil: null } };
  assert.equal(await store.release('a', 'evm', ADDRESS_0, settled), true);
});

test('a wallet-switch release fails once a later request took a new token or renewed the window', async () => {
  const store = new MemoryStore();
  const firstUntil = new Date((TS + 60) * 1000);
  await store.reserve('a', 'evm', ADDRESS_0, 't1');
  await store.finishRegister('a', 'evm', ADDRESS_0, 't1', false);
  // The switch reconciled this generation: no token, window lapsing at TS + 60.
  const reconciled = { generation: { registerToken: null, registerPendingUntil: firstUntil } };
  store.clock = (TS + 61) * 1000;

  // A later request took a new token (and a new window) before the delete.
  await store.reserve('a', 'evm', ADDRESS_0, 't2');
  store.clock = (TS + 200) * 1000;
  assert.equal(await store.release('a', 'evm', ADDRESS_0, reconciled), false);
  // Even matching the new token, a stale pending-until does not match.
  assert.equal(await store.release('a', 'evm', ADDRESS_0, {
    generation: { registerToken: 't2', registerPendingUntil: firstUntil },
  }), false);
  // A matching token with a renewed window does not match the old generation either.
  await store.finishRegister('a', 'evm', ADDRESS_0, 't2', false);
  assert.equal(await store.release('a', 'evm', ADDRESS_0, reconciled), false);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  // The current generation, once lapsed, may be released.
  assert.equal(await store.release('a', 'evm', ADDRESS_0, {
    generation: { registerToken: null, registerPendingUntil: new Date((TS + 121) * 1000) },
  }), true);
});

test('an unregistered answer from a resolve that started while the lease was open never releases it', async () => {
  const store = new MemoryStore();
  // An earlier register's outcome is unknown: its window is open until TS + IN_FLIGHT.
  const lost = registrationGate(UNREGISTERED, () => ({ status: 504, body: {} }));
  const input = { address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS };
  await assert.rejects(completeRegistration({ store, configured: () => true, client: lost.client, now: () => TS }, 'a', input), { code: 'gate_unavailable' });
  const until = store.rows.get('a')?.registerPendingUntil?.getTime();
  assert.equal(until, (TS + REGISTRATION_IN_FLIGHT_SECONDS) * 1000);

  // The switch's resolve starts while the lease is open, Gate observes "unregistered",
  // and the answer only arrives after the lease has lapsed (the clock jumps meanwhile).
  store.clock = (TS + REGISTRATION_IN_FLIGHT_SECONDS - 1) * 1000;
  const calls: string[] = [];
  const client = () => new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => TS,
    fetch: async (url: string) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path.endsWith('/users/resolve')) {
        store.clock = (TS + REGISTRATION_IN_FLIGHT_SECONDS + 5) * 1000;
        return { ok: true, status: 200, text: async () => JSON.stringify(ok(UNREGISTERED).body) };
      }
      if (path.endsWith('/users/sign-message')) return { ok: true, status: 200, text: async () => JSON.stringify(ok({ message: MESSAGE, timestamp: TS }).body) };
      throw new Error(`unexpected ${path}`);
    },
  });
  const deps = { store, configured: () => true, client, now: () => TS };
  await assert.rejects(registrationChallenge(deps, 'a', ADDRESS_1), { code: 'gate_registration_in_progress' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  assert.ok(!store.log.some((entry) => entry.startsWith('release')));
  assert.ok(!calls.some((path) => path.endsWith('/users/sign-message')));

  // A fresh resolve that starts after expiry may release it.
  await registrationChallenge(deps, 'a', ADDRESS_1);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
});

test('a definitive rejection confirmed unregistered clears the marker and releases the reservation', async () => {
  const store = new MemoryStore();
  const { client } = registrationGate(UNREGISTERED, () => ({ status: 400, body: { label: 'INVALID_SIGNATURE' } }));
  await assert.rejects(completeRegistration({ store, configured: () => true, client, now: () => TS }, 'a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  }));
  // The owning request releases with its own token in one step.
  assert.deepEqual(store.log, [`reserve ${ADDRESS_0}`, `release ${ADDRESS_0}`]);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
});

/** A Gate whose users/register calls hang until released one by one, with scripted answers. */
function heldRegisterGate(resolveReply: () => unknown) {
  const held: Array<(reply: { ok: boolean; status: number; body: unknown }) => void> = [];
  let onRegister: () => void = () => undefined;
  const calls: string[] = [];
  const client = () => new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => TS,
    fetch: async (url: string) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path.endsWith('/users/register')) {
        const reply = await new Promise<{ ok: boolean; status: number; body: unknown }>((resolve) => { held.push(resolve); onRegister(); });
        return { ok: reply.ok, status: reply.status, text: async () => JSON.stringify(reply.body) };
      }
      if (path.endsWith('/users/resolve')) return { ok: true, status: 200, text: async () => JSON.stringify(ok(resolveReply()).body) };
      throw new Error(`unexpected ${path}`);
    },
  });
  const registerStarted = () => new Promise<void>((resolve) => { onRegister = resolve; });
  return { held, calls, client, registerStarted };
}

test('a concurrent register for the same wallet never takes over or releases an in-flight reservation', async () => {
  const store = new MemoryStore();
  const { held, calls, client, registerStarted } = heldRegisterGate(() => UNREGISTERED);
  const deps = { store, configured: () => true, client, now: () => TS };
  const input = { address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS };
  const started = registerStarted();
  const first = completeRegistration(deps, 'a', input);
  await started;
  const firstToken = store.tokens.get('a');

  // A second register (another tab) while the first is in flight is refused before Gate sees it.
  await assert.rejects(completeRegistration(deps, 'a', input), { code: 'gate_registration_in_progress' });
  assert.equal(store.tokens.get('a'), firstToken);
  assert.equal(calls.filter((path) => path.endsWith('/users/register')).length, 1);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');

  // Even if a superseded request's late definitive 4xx tried to release, it does not own the lease.
  assert.equal(await store.release('a', 'evm', ADDRESS_0, { token: 'superseded-token' }), false);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');

  // The owner's own definitive rejection, confirmed unregistered, may release it.
  held[0]!({ ok: false, status: 400, body: { label: 'INVALID_SIGNATURE' } });
  await assert.rejects(first, { code: 'gate_invalid_signature' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
});

test('a retry that inherits an unsettled register window does not release it on its own rejection', async () => {
  const store = new MemoryStore();
  // First register: Gate's answer is lost (504) and resolve says not registered yet.
  const lost = registrationGate(UNREGISTERED, () => ({ status: 504, body: {} }));
  const input = { address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS };
  await assert.rejects(completeRegistration({ store, configured: () => true, client: lost.client, now: () => TS }, 'a', input), { code: 'gate_unavailable' });
  assert.equal(store.tokens.has('a'), false);
  const window = store.rows.get('a')?.registerPendingUntil?.getTime();
  assert.equal(window, (TS + REGISTRATION_IN_FLIGHT_SECONDS) * 1000);

  // The retry may proceed (nothing is in flight), but the first register may still land at Gate.
  const rejected = registrationGate(UNREGISTERED, () => ({ status: 400, body: { label: 'INVALID_SIGNATURE' } }));
  await assert.rejects(completeRegistration({ store, configured: () => true, client: rejected.client, now: () => TS + 5 }, 'a', input), { code: 'gate_invalid_signature' });
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  assert.ok((store.rows.get('a')?.registerPendingUntil?.getTime() || 0) >= window!);
  assert.ok(!store.log.some((entry) => entry.startsWith('release')));
});

test('an abandoned lease (owner crashed) can be taken over once it lapses', async () => {
  const store = new MemoryStore();
  await store.reserve('a', 'evm', ADDRESS_0, 'crashed');
  store.clock = (TS + 30) * 1000;
  assert.equal(await store.reserve('a', 'evm', ADDRESS_0, 'next'), null);
  store.clock = (TS + 61) * 1000;
  assert.deepEqual(
    await store.reserve('a', 'evm', ADDRESS_0, 'next'),
    { inherited: false, until: new Date((TS + 121) * 1000) },
  );
  assert.equal(store.tokens.get('a'), 'next');
});

test('the Broker client enforces its own request deadline, whatever fetch is injected', async () => {
  let aborted = false;
  const client = new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => TS,
    requestTimeoutMs: 20,
    // Ignores nothing but never answers on its own.
    fetch: (_url, init) => new Promise((_, reject) => {
      init.signal?.addEventListener('abort', () => { aborted = true; reject(new Error('aborted')); });
    }),
  });
  await assert.rejects(client.platform('users/resolve'), (error: unknown) => {
    assert.equal((error as { name?: string }).name, 'GateBrokerError');
    assert.equal((error as { status?: number }).status, 504);
    return true;
  });
  assert.equal(aborted, true);
  // A fetch that ignores the abort signal still cannot outlast the deadline.
  const deaf = new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    requestTimeoutMs: 20,
    fetch: () => new Promise(() => undefined),
  });
  await assert.rejects(deaf.platform('users/resolve'), { status: 504 });
  assert.ok(REGISTRATION_IN_FLIGHT_SECONDS * 1000 > 2 * BROKER_REQUEST_TIMEOUT_MS);
});

test('a Broker request that times out during a stalled clock sync never dispatches afterwards, even to a deaf fetch', async () => {
  const calls: string[] = [];
  let releaseSync: (() => void) | undefined;
  const client = new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => TS,
    syncClock: true,
    requestTimeoutMs: 20,
    // Ignores the abort signal entirely.
    fetch: (url) => {
      calls.push(url);
      if (url.endsWith('/api/v4/prediction/time')) {
        return new Promise((resolve) => {
          releaseSync = () => resolve({ ok: true, status: 200, text: async () => JSON.stringify({ server_time: TS }) });
        });
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0, data: { success: true } }) });
    },
  });
  await assert.rejects(
    client.platform('users/register', { method: 'POST', body: { wallet_address: ADDRESS_0 }, idempotencyKey: 'k', walletAddress: ADDRESS_0 }),
    (error: unknown) => {
      assert.equal((error as { name?: string }).name, 'GateBrokerError');
      assert.equal((error as { status?: number }).status, 504);
      return true;
    },
  );
  assert.deepEqual(calls, ['https://example.invalid/api/v4/prediction/time']);
  // Releasing the stalled sync after the caller saw 504 must not lead to a POST.
  assert.ok(releaseSync);
  releaseSync();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ['https://example.invalid/api/v4/prediction/time']);
});

test('a blocked event loop cannot let register dispatch before the overdue timeout callback', async () => {
  const calls: string[] = [];
  let syncAborted = false;
  const client = new GateBrokerClient({
    config: { apiKey: 'test-broker-key', apiSecret: 'test-broker-secret', baseUrl: 'https://example.invalid' },
    now: () => TS,
    syncClock: true,
    requestTimeoutMs: 20,
    fetch: async (url, init) => {
      const path = new URL(url).pathname;
      calls.push(path);
      if (path.endsWith('/prediction/time')) {
        init.signal?.addEventListener('abort', () => { syncAborted = true; });
        const resumeAt = performance.now() + 30;
        while (performance.now() < resumeAt) { /* Keep timers from running until clock sync resolves. */ }
        return { ok: true, status: 200, text: async () => JSON.stringify({ server_time: TS }) };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(ok({ success: true }).body) };
    },
  });

  await assert.rejects(client.platform('users/register', { method: 'POST' }), { status: 504 });
  assert.deepEqual(calls, ['/api/v4/prediction/time']);
  assert.equal(syncAborted, false);
});

test('registration gets a full lease when reservation work is slow before commit', async () => {
  class SlowStore extends MemoryStore {
    async reserve(...args: Parameters<MemoryStore['reserve']>) {
      this.clock += REGISTRATION_IN_FLIGHT_SECONDS * 1000;
      return super.reserve(...args);
    }
  }
  const store = new SlowStore();
  let untilAtRegister: number | undefined;
  const { client, calls } = registrationGate(resolveOnly(ADDRESS_0), () => {
    untilAtRegister = store.rows.get('a')?.registerPendingUntil?.getTime();
    return ok({ user_id: 'u-1' });
  });
  await completeRegistration({ store, configured: () => true, client, now: () => TS }, 'a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  });
  assert.equal(calls.filter(({ method }) => method === 'POST').length, 1);
  assert.equal(untilAtRegister, store.clock + REGISTRATION_IN_FLIGHT_SECONDS * 1000);
});

test('register keeps the committed reservation when the remaining lease cannot fit register and resolve', async () => {
  class StalledStore extends MemoryStore {
    async reserve(...args: Parameters<MemoryStore['reserve']>) {
      const committed = await super.reserve(...args);
      this.clock += REGISTRATION_IN_FLIGHT_SECONDS * 1000 - 2 * BROKER_REQUEST_TIMEOUT_MS;
      return committed;
    }
  }
  const store = new StalledStore();
  const { client, calls } = gate({});
  await assert.rejects(completeRegistration({ store, configured: () => true, client, now: () => TS }, 'a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  }), { code: 'gate_unavailable' });
  assert.deepEqual(calls, []);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
  assert.equal(store.rows.get('a')?.registerPendingUntil?.getTime(), (TS + REGISTRATION_IN_FLIGHT_SECONDS) * 1000);
});

test('a switching worker with a fast clock cannot release an open store lease', async () => {
  const store = new MemoryStore();
  await store.reserve('a', 'evm', ADDRESS_0);
  const { client, calls } = gate({
    'GET /api/v4/dexbuilder/users/resolve': () => ok(UNREGISTERED),
  });
  const now = () => TS + REGISTRATION_IN_FLIGHT_SECONDS + 1;
  await assert.rejects(registrationChallenge({ store, configured: () => true, client, now }, 'a', ADDRESS_1),
    { code: 'gate_registration_in_progress' });
  assert.deepEqual(calls.map(({ url }) => url.pathname), ['/api/v4/dexbuilder/users/resolve']);
  assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), 'a');
});

test('a registrar with a slower clock cannot dispatch after a wallet switch releases its reservation', async () => {
  let notifyCommit!: () => void;
  const committed = new Promise<void>((resolve) => { notifyCommit = resolve; });
  let resume!: () => void;
  const stalled = new Promise<void>((resolve) => { resume = resolve; });
  class StalledStore extends MemoryStore {
    async reserve(...args: Parameters<MemoryStore['reserve']>) {
      const result = await super.reserve(...args);
      notifyCommit();
      await stalled;
      return result;
    }
  }
  const store = new StalledStore();
  const original = gate({});
  const deps = { store, configured: () => true, client: original.client, now: () => TS };
  const first = completeRegistration(deps, 'a', {
    address: ADDRESS_0, message: MESSAGE, signature: SIG_BY_0, timestamp: TS,
  });
  await committed;
  try {
    const switchTime = TS + REGISTRATION_IN_FLIGHT_SECONDS + 1;
    const switching = gate({
      'GET /api/v4/dexbuilder/users/resolve': () => ok(UNREGISTERED),
      'GET /api/v4/dexbuilder/users/sign-message': () => ok({ message: MESSAGE, timestamp: switchTime }),
    });
    const switchDeps = { ...deps, client: switching.client, now: () => switchTime };
    store.clock = switchTime * 1000;
    await registrationChallenge(switchDeps, 'a', ADDRESS_1);
    assert.equal(await store.ownerOfAddress('evm', ADDRESS_0), null);
    // A backward adjustment cannot revive the released token.
    store.clock = TS * 1000;
  } finally {
    resume();
  }
  await assert.rejects(first, { code: 'gate_unavailable' });
  assert.deepEqual(original.calls, []);
});
