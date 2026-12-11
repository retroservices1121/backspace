// Gate account mapping and registration for a signed-in Backspace user.
//
// Server-only. Storage is abstracted behind GateAccountStore so this module
// stays free of Prisma and can be tested with an in-memory store; apps/web
// wires the Prisma implementation.
//
// The mapping is identity only (Backspace user ↔ registered wallet, Gate
// user id, broker uid). Gate stays the authority for balances, orders,
// positions and fills; nothing here stores them.
//
// Registration is non-custodial: the user's own wallet signs Gate's
// sign-message text on the client. The server only checks that the
// signature recovers to the claimed address, then calls Gate.
//
// Never log Broker keys, SIGN, wallet signatures or request bodies here.
// Keep TypeScript 4.6 compatible: apps/web compiles this file.

import { createHash, randomUUID } from 'crypto';

import {
  BROKER_REQUEST_TIMEOUT_MS,
  BrokerDispatchDeadlineError,
  GateBrokerClient,
  isBrokerDispatchDeadlineError,
  isBrokerNotConfiguredError,
  isGateBrokerError,
  KNOWN_GATE_LABELS,
  type BrokerProduct,
  type BrokerRequestOptions,
} from './broker';
import { normalizeEvmAddress, verifyPersonalSign } from './evm';

export type GateAccountProduct = 'prediction' | 'event_contracts';
export type GateWalletChain = 'evm';

/** Gate registration status for one Backspace user and chain. */
export type GateAccountRecord = {
  chain: GateWalletChain;
  /** Lowercased EVM address. */
  address: string;
  gateUserId: string | null;
  brokerUid: string | null;
  projectId: string | null;
  registeredAt: Date | null;
  resolvedAt: Date | null;
  active: boolean;
  signerProvider: string;
  /**
   * While set and in the future, a users/register for this reservation may
   * still be in flight: it must not be released or replaced.
   */
  registerPendingUntil?: Date | null;
  /**
   * Server-internal: the request that currently owns the register lease, if
   * any. Used only to tie a release to the reservation generation that was
   * reconciled. Never return it on an HTTP API or client-facing view.
   */
  registerToken?: string | null;
};

/** The reservation generation a wallet switch reconciled with Gate. */
export type GateRegisterGeneration = { registerToken: string | null; registerPendingUntil: Date | null };

/**
 * What a release must still match at delete time:
 * - `{ token }`: the owning request releasing after Gate definitively
 *   rejected its own register (the token must still own the reservation).
 * - `{ generation }`: a wallet switch releasing a reservation it reconciled.
 *   The stored token and `registerPendingUntil` must equal the snapshot (a
 *   later request that took a new token or renewed the window wins), and the
 *   window must have lapsed on the store clock.
 */
export type GateReleaseGuard = { token: string } | { generation: GateRegisterGeneration };

/**
 * Result of reserving: `inherited` is true when an earlier register for this
 * address has finished without a settled outcome and its window is still
 * open. Such a register may still land at Gate, so the new owner must not
 * release the reservation on its own rejection.
 */
export type GateReserveResult = { inherited: boolean; until: Date };

export interface GateAccountStore {
  /** The user's mapping for a chain, if any. */
  findByAuthId(authId: string, chain: GateWalletChain): Promise<GateAccountRecord | null>;
  /** authId of the Backspace user that owns (chain, address), if any. */
  ownerOfAddress(chain: GateWalletChain, address: string): Promise<string | null>;
  /**
   * Durably reserve the verified binding and mark a register in flight
   * before Gate is contacted. Must be committed on its own, never
   * inside a transaction that also waits on Gate, and must refuse (not
   * overwrite) a different existing address; callers reconcile and release a
   * confirmed-unregistered reservation first.
   *
   * Sample the store clock after any lock wait. If another token
   * still holds an open lease, return null. Otherwise take ownership and
   * return the committed expiry, preserving any later existing expiry and
   * allowing a full in-flight window from commit.
   */
  reserve?(authId: string, chain: GateWalletChain, address: string, token: string): Promise<GateReserveResult | null>;
  /** Store wall clock in epoch milliseconds, sampled before starting reconciliation. */
  registrationClock?(): Promise<number>;
  /**
   * Under the reservation lock, verify the address, token and registration state,
   * then use the store clock to return the time left before the dispatch cutoff.
   * An already-registered wallet still needs Gate to verify a fresh signature.
   */
  registerDispatchBudget?(authId: string, chain: GateWalletChain, address: string, token: string, registered: boolean): Promise<number | null>;
  /**
   * The register owning `token` is no longer outstanding: clear the token if
   * it still holds it. `settled` (Gate's outcome is known) also clears
   * `registerPendingUntil`; otherwise the window stays open until it lapses.
   */
  finishRegister?(authId: string, chain: GateWalletChain, address: string, token: string, settled: boolean): Promise<void>;
  /**
   * Release this address only while it is an incomplete reservation that
   * still matches `guard` (see GateReleaseGuard), checked atomically with the
   * delete. Returns whether it was released.
   */
  release?(authId: string, chain: GateWalletChain, address: string, guard: GateReleaseGuard): Promise<boolean>;
  /** Insert or update the user's mapping for record.chain. */
  save(authId: string, record: GateAccountRecord): Promise<GateAccountRecord>;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class GateAccountError extends Error {
  status: number;

  code: string;

  /** Optional client-safe data (never upstream text), e.g. the attempt a client should resume. */
  details?: unknown;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'GateAccountError';
    this.status = status;
    this.code = code;
    Object.setPrototypeOf(this, GateAccountError.prototype);
  }
}

export function isGateAccountError(error: unknown): error is GateAccountError {
  return error instanceof GateAccountError
    || Boolean(error && typeof error === 'object' && (error as { name?: unknown }).name === 'GateAccountError');
}

export const gateNotConfigured = () => new GateAccountError(
  503,
  'gate_broker_not_configured',
  'Gate trading is not enabled on this server yet. Live public markets remain available.',
);

export const gateRegistrationRequired = () => new GateAccountError(
  409,
  'gate_registration_required',
  'Set up your trading wallet to trade, deposit or withdraw. Registration takes one signature.',
);

export type GateErrorContext = 'account' | 'register';

/** Map Broker client failures to fixed, client-safe errors. Raw upstream text never passes through. */
export function mapGateError(error: unknown, context: GateErrorContext = 'account'): GateAccountError {
  if (isGateAccountError(error)) return error;
  if (isBrokerNotConfiguredError(error)) return gateNotConfigured();
  if (!isGateBrokerError(error)) {
    return new GateAccountError(502, 'gate_unavailable', 'Gate is unavailable right now. Try again shortly.');
  }
  if (error.status === 401 || error.status === 403) {
    // Our Broker key, permission, IP allowlist or clock. Not the user's fault.
    return new GateAccountError(502, 'gate_broker_rejected', 'Gate did not accept Backspace\'s Broker credentials.');
  }
  if (error.status === 429) {
    return new GateAccountError(429, 'gate_rate_limited', 'Gate is rate limiting requests. Try again shortly.');
  }
  if (context === 'account' && error.status === 409) {
    return new GateAccountError(422, 'gate_rejected', 'Gate rejected the request.');
  }
  if (error.status >= 400 && error.status < 500) {
    const label = error.label;
    const known = label && Object.prototype.hasOwnProperty.call(KNOWN_GATE_LABELS, label) ? KNOWN_GATE_LABELS[label] : undefined;
    if (label && known) return new GateAccountError(error.status, `gate_${label.toLowerCase()}`, known);
    if (context === 'register') {
      return new GateAccountError(400, 'gate_registration_rejected', 'Gate did not accept this wallet registration. Request a new signing message and try again.');
    }
    return new GateAccountError(error.status, 'gate_rejected', 'Gate rejected the request.');
  }
  return new GateAccountError(502, 'gate_unavailable', 'Gate is unavailable right now. Try again shortly.');
}

// ---------------------------------------------------------------------------
// Wallet resolution
// ---------------------------------------------------------------------------

/**
 * Registered wallet for this user (lowercase), or null. Only a mapping that
 * completed Gate registration and is active counts. Never fabricates or
 * derives an address.
 */
export async function resolveRegisteredWallet(store: GateAccountStore, authId: string): Promise<string | null> {
  if (!authId) return null;
  const record = await store.findByAuthId(authId, 'evm');
  if (!record || !record.active || !record.registeredAt) return null;
  return normalizeEvmAddress(record.address);
}

export type AccountRequestDeps = {
  store: GateAccountStore;
  /** True when Broker credentials are present. */
  configured: () => boolean;
  /** Construct a Broker client; throw when not configured. */
  client: () => GateBrokerClient;
};

/**
 * Signed private request for a Backspace user. 503 when Broker credentials
 * are missing, 409 `gate_registration_required` when the user has no
 * registered wallet. Always sends X-User-Wallet-Address for the user's own
 * registered wallet.
 */
export async function accountRequest<T>(
  deps: AccountRequestDeps,
  authId: string,
  product: BrokerProduct,
  subpath: string,
  options: Omit<BrokerRequestOptions, 'walletAddress'> = {},
): Promise<T> {
  if (!deps.configured()) throw gateNotConfigured();
  const walletAddress = await resolveRegisteredWallet(deps.store, authId);
  if (!walletAddress) throw gateRegistrationRequired();
  const client = buildClient(deps);
  try {
    return await client.product<T>(product, subpath, { ...options, walletAddress });
  } catch (error) {
    throw mapGateError(error);
  }
}

function buildClient(deps: AccountRequestDeps): GateBrokerClient {
  try {
    return deps.client();
  } catch {
    // Missing credentials or an invalid / non-https GATE_DEXBUILDER_API_URL.
    throw gateNotConfigured();
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

/** Accept signing messages up to this old (seconds) and this far in the future. */
export const REGISTRATION_MAX_AGE_SECONDS = 15 * 60;
export const REGISTRATION_MAX_SKEW_SECONDS = 2 * 60;
/**
 * How long a reservation stays marked in flight after it commits
 * when its outcome is not known. Must outlast the register request and the
 * resolve that follows it, each bounded by the Broker client's deadline.
 */
export const REGISTRATION_IN_FLIGHT_SECONDS = 60;
if (REGISTRATION_IN_FLIGHT_SECONDS * 1000 <= 2 * BROKER_REQUEST_TIMEOUT_MS) {
  throw new Error('REGISTRATION_IN_FLIGHT_SECONDS must outlast the Broker request deadline.');
}

type SignMessage = { message?: unknown; timestamp?: unknown };
type RegisterResult = { user_id?: unknown; broker_uid?: unknown; project_id?: unknown; bound?: unknown; created?: unknown };
type ResolveResult = { registered?: unknown; user_id?: unknown; broker_uid?: unknown; activite?: unknown; active?: unknown };

export type RegistrationChallenge = { chain: GateWalletChain; address: string; message: string; timestamp: number };

export type RegistrationDeps = {
  store: GateAccountStore;
  configured: () => boolean;
  client: () => GateBrokerClient;
  now?: () => number;
  deviceType?: BrokerRequestOptions['deviceType'];
};

async function assertAddressAvailable(store: GateAccountStore, authId: string, address: string): Promise<GateAccountRecord | null> {
  const owner = await store.ownerOfAddress('evm', address);
  if (owner && owner !== authId) {
    throw new GateAccountError(409, 'gate_wallet_in_use', 'This wallet is already linked to another Backspace account.');
  }
  const existing = await store.findByAuthId(authId, 'evm');
  if (existing?.registeredAt && existing.address !== address) {
    // Changing the bound wallet would strand funds in the old wallet's Vault.
    throw walletAlreadyBound();
  }
  return existing;
}

function requireAddress(raw: unknown): string {
  const address = normalizeEvmAddress(raw);
  if (!address) throw new GateAccountError(400, 'invalid_wallet_address', 'A valid EVM wallet address is required.');
  return address;
}

const walletAlreadyBound = () => new GateAccountError(409, 'gate_wallet_already_bound', 'Your account already has a registered trading wallet.');

const registrationInProgress = () => new GateAccountError(
  409,
  'gate_registration_in_progress',
  'A wallet registration is still being confirmed. Try again in a minute.',
);

const registrationUnconfirmed = () => new GateAccountError(
  502,
  'gate_registration_unconfirmed',
  'Gate has not confirmed this registration yet. Try again shortly.',
);

type ResolveOutcome =
  | { state: 'registered'; resolved: ResolveResult; userId: string }
  | { state: 'unregistered' }
  | { state: 'unknown' };

/** Ask Gate whether `address` is registered. Network or upstream failures are `unknown`, never `unregistered`. */
async function resolveAddress(client: GateBrokerClient, address: string, deviceType: RegistrationDeps['deviceType']): Promise<ResolveOutcome> {
  let resolved: ResolveResult;
  try {
    resolved = await client.platform<ResolveResult>('users/resolve', { query: [['chain', 'evm'], ['address', address]], deviceType });
  } catch {
    return { state: 'unknown' };
  }
  const userId = idString(resolved && resolved.user_id);
  if (resolved && resolved.registered === true && userId) return { state: 'registered', resolved, userId };
  if (resolved && resolved.registered === false) return { state: 'unregistered' };
  return { state: 'unknown' };
}

function nowSeconds(deps: RegistrationDeps): number {
  return (deps.now || (() => Math.floor(Date.now() / 1000)))();
}

async function persistRegistered(
  deps: RegistrationDeps,
  authId: string,
  address: string,
  outcome: { resolved: ResolveResult; userId: string },
  existing: GateAccountRecord | null,
  registered: RegisterResult | null = null,
): Promise<GateAccountRecord> {
  const at = new Date(nowSeconds(deps) * 1000);
  const { resolved } = outcome;
  const activeFlag = resolved.activite !== undefined ? resolved.activite : resolved.active;
  const same = existing && existing.address === address ? existing : null;
  return deps.store.save(authId, {
    chain: 'evm',
    address,
    gateUserId: outcome.userId,
    brokerUid: idString(resolved.broker_uid) || idString(registered && registered.broker_uid) || (same ? same.brokerUid : null),
    projectId: idString(registered && registered.project_id) || (same ? same.projectId : null),
    registeredAt: (same && same.registeredAt) || at,
    resolvedAt: at,
    active: activeFlag !== false,
    signerProvider: 'cdp',
  });
}

/**
 * Before moving this user to `address`, settle an incomplete reservation of a
 * different wallet. Gate may have accepted an earlier register whose
 * response was lost, so the reserved wallet is only released once Gate
 * reports it as not registered. If Gate reports it registered, the binding is
 * persisted and the switch is refused. If Gate cannot be asked, the
 * reservation stays and the switch fails closed.
 *
 * An "unregistered" answer only counts if the resolve started after the
 * reconciled lease had already lapsed: while it is open a register may land
 * at Gate after Gate's observation, even if the answer arrives later. The
 * release is tied to the snapshotted generation, so a request that took a
 * new token or renewed the window since keeps the reservation.
 */
async function settleOtherReservation(
  deps: RegistrationDeps,
  client: GateBrokerClient,
  authId: string,
  existing: GateAccountRecord | null,
  address: string,
): Promise<void> {
  if (!existing || existing.address === address) return;
  if (existing.registeredAt) throw walletAlreadyBound();
  const generation: GateRegisterGeneration = {
    registerToken: existing.registerToken ?? null,
    registerPendingUntil: existing.registerPendingUntil ?? null,
  };
  // Sampled before Gate is asked: whether this observation can be post-expiry.
  const resolveStart = generation.registerPendingUntil ? await deps.store.registrationClock?.() : undefined;
  const openAtStart = generation.registerPendingUntil !== null
    && (resolveStart === undefined || generation.registerPendingUntil.getTime() > resolveStart);
  const outcome = await resolveAddress(client, existing.address, deps.deviceType);
  if (outcome.state === 'registered') {
    // Gate accepted it, even if a register is still in flight: keep the first binding.
    await persistRegistered(deps, authId, existing.address, outcome, existing);
    throw walletAlreadyBound();
  }
  // Not registered *yet* is not final while a register may still land; a
  // lease that lapses while this resolve is in flight needs a fresh resolve.
  if (openAtStart) throw registrationInProgress();
  if (outcome.state !== 'unregistered') throw registrationUnconfirmed();
  if (!deps.store.release) throw registrationUnconfirmed();
  // The store re-checks atomically: a register that started since we read it keeps the reservation.
  if (!await deps.store.release(authId, 'evm', existing.address, { generation })) throw registrationInProgress();
}

/** Step 1: Gate's sign-message for the user's wallet. */
export async function registrationChallenge(deps: RegistrationDeps, authId: string, rawAddress: unknown): Promise<RegistrationChallenge> {
  if (!deps.configured()) throw gateNotConfigured();
  const address = requireAddress(rawAddress);
  const existing = await assertAddressAvailable(deps.store, authId, address);
  const client = buildClient(deps);
  await settleOtherReservation(deps, client, authId, existing, address);
  let result: SignMessage;
  try {
    result = await client.platform<SignMessage>('users/sign-message', { query: [['chain', 'evm'], ['address', address]], deviceType: deps.deviceType });
  } catch (error) {
    throw mapGateError(error, 'register');
  }
  const message = result && typeof result.message === 'string' ? result.message : '';
  const timestamp = result && typeof result.timestamp === 'number' && Number.isSafeInteger(result.timestamp) ? result.timestamp : NaN;
  if (!message || !Number.isFinite(timestamp)) {
    throw new GateAccountError(502, 'gate_unavailable', 'Gate returned an unreadable signing message. Try again shortly.');
  }
  return { chain: 'evm', address, message, timestamp };
}

export type RegistrationInput = { address?: unknown; message?: unknown; signature?: unknown; timestamp?: unknown };

/** Stable per attempt so a retried request reuses Gate's idempotent result. */
export function registrationIdempotencyKey(authId: string, address: string, timestamp: number): string {
  return createHash('sha256').update(`gate-register\n${authId}\n${address}\n${timestamp}`, 'utf8').digest('hex').slice(0, 64);
}

function idString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/**
 * Step 2: verify the wallet signature locally, register with Gate (always,
 * so Gate re-verifies the signature and message freshness even for an
 * already-registered wallet), confirm with resolve, then persist.
 */
export async function completeRegistration(deps: RegistrationDeps, authId: string, input: RegistrationInput): Promise<GateAccountRecord> {
  if (!deps.configured()) throw gateNotConfigured();
  const address = requireAddress(input.address);
  const message = typeof input.message === 'string' ? input.message : '';
  const signature = typeof input.signature === 'string' ? input.signature.trim() : '';
  const timestamp = typeof input.timestamp === 'number' && Number.isSafeInteger(input.timestamp) ? input.timestamp : NaN;
  if (!message || !signature || !Number.isFinite(timestamp)) {
    throw new GateAccountError(400, 'invalid_registration', 'Registration needs the signing message, its timestamp and the wallet signature.');
  }
  const now = nowSeconds(deps);
  if (timestamp < now - REGISTRATION_MAX_AGE_SECONDS || timestamp > now + REGISTRATION_MAX_SKEW_SECONDS) {
    throw new GateAccountError(400, 'gate_signing_message_expired', 'This signing message has expired. Request a new one and sign again.');
  }
  if (!verifyPersonalSign(message, signature, address)) {
    throw new GateAccountError(400, 'gate_signature_mismatch', 'The signature does not match this wallet address.');
  }
  const existing = await assertAddressAvailable(deps.store, authId, address);
  const client = buildClient(deps);
  await settleOtherReservation(deps, client, authId, existing, address);
  const current = existing && existing.address === address ? existing : null;
  // Commit the reservation and its in-flight marker before Gate sees the
  // register, so a lost response, crash or failed later write still leaves a
  // reservation that a wallet switch must reconcile with Gate first.
  const token = randomUUID();
  const checkDispatchBudget = deps.store.registerDispatchBudget?.bind(deps.store);
  if (!deps.store.reserve || !checkDispatchBudget) throw registrationUnconfirmed();
  const reservation = await deps.store.reserve(authId, 'evm', address, token);
  if (!reservation) throw registrationInProgress();
  // This request owns the lease until it calls `finish` or `release` with its token.
  let finished = false;
  const finish = async (settled: boolean) => {
    finished = true;
    await deps.store.finishRegister?.(authId, 'evm', address, token, settled);
  };

  try {
    let registered: RegisterResult;
    try {
      registered = await client.platform<RegisterResult>('users/register', {
        method: 'POST',
        body: { chain: 'evm', address, sign: signature, timestamp },
        idempotencyKey: registrationIdempotencyKey(authId, address, timestamp),
        dispatchBudget: async () => {
          try {
            return await checkDispatchBudget(authId, 'evm', address, token, Boolean(current?.registeredAt));
          } catch {
            throw new BrokerDispatchDeadlineError();
          }
        },
        deviceType: deps.deviceType,
      });
    } catch (error) {
      if (isBrokerDispatchDeadlineError(error)) throw mapGateError(error, 'register');
      // An earlier attempt may have registered this wallet even though this
      // request failed (lost response, conflict, retry). Gate's resolve decides.
      const outcome = await resolveAddress(client, address, deps.deviceType);
      if (outcome.state === 'registered') {
        const record = await persistRegistered(deps, authId, address, outcome, current);
        await finish(true);
        return record;
      }
      const definitive = isGateBrokerError(error) && error.status >= 400 && error.status < 500
        && ![408, 409, 425, 429].includes(error.status);
      if (outcome.state === 'unregistered' && definitive && !reservation.inherited && deps.store.release) {
        // Gate refused this request and confirms the wallet is not registered:
        // free it, but only while this request still owns the reservation.
        // An inherited window (an earlier register may still land) and
        // conflict or transient statuses keep it; a later switch reconciles.
        finished = await deps.store.release(authId, 'evm', address, { token });
      }
      throw mapGateError(error, 'register');
    }

    const outcome = await resolveAddress(client, address, deps.deviceType);
    const registeredUserId = idString(registered && registered.user_id);
    if (outcome.state !== 'registered' || (registeredUserId && registeredUserId !== outcome.userId)) {
      // Gate accepted the register but resolve has not caught up: keep the
      // window open so nothing releases it on a stale "unregistered".
      throw registrationUnconfirmed();
    }
    const record = await persistRegistered(deps, authId, address, outcome, current, registered);
    await finish(true);
    return record;
  } finally {
    // No longer outstanding from here: hand back ownership but keep the
    // window, since Gate's outcome is not settled. Best effort; a lost write
    // leaves the token to lapse with the lease.
    if (!finished) await finish(false).catch(() => undefined);
  }
}

/**
 * Re-check a stored registration with Gate's resolve and update
 * resolvedAt / active. Returns the (possibly updated) record, or null when
 * the user has none. Used by the account status route.
 */
export async function refreshRegistration(deps: RegistrationDeps, authId: string): Promise<GateAccountRecord | null> {
  const existing = await deps.store.findByAuthId(authId, 'evm');
  if (!existing?.registeredAt || !deps.configured()) return existing;
  const client = buildClient(deps);
  let resolved: ResolveResult;
  try {
    resolved = await client.platform<ResolveResult>('users/resolve', { query: [['chain', 'evm'], ['address', existing.address]], deviceType: deps.deviceType });
  } catch (error) {
    throw mapGateError(error);
  }
  const now = (deps.now || (() => Math.floor(Date.now() / 1000)))();
  const resolvedUserId = idString(resolved && resolved.user_id);
  const registered = Boolean(resolved && resolved.registered === true && resolvedUserId);
  if (registered && existing.gateUserId && resolvedUserId !== existing.gateUserId) {
    // Gate now maps this wallet to a different user. Stop using it until it is re-registered.
    return deps.store.save(authId, { ...existing, active: false, resolvedAt: new Date(now * 1000) });
  }
  const activeFlag = resolved && (resolved.activite !== undefined ? resolved.activite : resolved.active);
  return deps.store.save(authId, {
    ...existing,
    gateUserId: registered ? resolvedUserId : existing.gateUserId,
    brokerUid: registered ? idString(resolved.broker_uid) || existing.brokerUid : existing.brokerUid,
    resolvedAt: new Date(now * 1000),
    active: registered && activeFlag !== false,
  });
}
