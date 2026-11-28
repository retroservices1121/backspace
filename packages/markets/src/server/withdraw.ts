// Server-side Gate withdrawal attempts.
//
// One active (non-terminal) attempt per registered user, stored durably so a
// second tab, device or server process cannot mint new signing data or
// submit a second withdrawal while the first is unresolved. The record holds
// the identity of an in-flight withdrawal only (reviewed terms, Gate's
// sign_data timestamp, the EIP-712 digest, a signature hash and Gate's
// event id). Balances are never stored: Gate stays the authority.
//
// Only this server can call Gate's withdraw/submit (it needs Broker
// credentials), so an attempt that was never submitted cannot have been
// accepted by Gate and is always safe to discard.
//
// Storage is behind WithdrawAttemptStore so this module stays Prisma-free
// and testable; apps/web wires the Prisma implementation.
// Never log signatures, Broker secrets or request bodies here.
// Keep TypeScript 4.6 compatible: apps/web compiles this file.

import { createHash, randomUUID } from 'crypto';

import { BROKER_REQUEST_TIMEOUT_MS, type BrokerRequestOptions, isBrokerDispatchDeadlineError, isGateBrokerError } from './broker';
import { GateAccountError, mapGateError } from './account';
import { bytesToHex, decodeTypedDataHex, hashTypedData, hexToBytes, recoverAddressFromDigest, splitSignature, type Eip712TypedData } from './evm';
import {
  checkWithdrawEcho, compareAmounts, issueWithdrawPreview, issueWithdrawSignToken, matchesWithdrawTypedData,
  matchesWithdrawTypedDataExtras, verifyWithdrawPreview, verifyWithdrawSignToken, withdrawPreviewExpiry,
  withdrawSignDataBody, withdrawSubmitBody, WITHDRAW_SIGN_TTL_MS,
  type FundingNetwork, type WithdrawConfirmation, type WithdrawSignBinding,
} from './funding';

export type WithdrawAttemptState =
  /** Preview issued; nothing signed yet. */
  | 'previewed'
  /** sign_data validated and bound; not yet sent to Gate. */
  | 'signed'
  /** Sent to Gate (or being sent); waiting for Gate's event to settle. */
  | 'submitted'
  /** Gate's answer was lost, transient, or lacked an event id. */
  | 'unconfirmed'
  | 'succeeded'
  | 'failed'
  | 'expired'
  | 'discarded';

export const ACTIVE_WITHDRAW_STATES: WithdrawAttemptState[] = ['previewed', 'signed', 'submitted', 'unconfirmed'];

export function isTerminalWithdrawState(state: WithdrawAttemptState): boolean {
  return !ACTIVE_WITHDRAW_STATES.includes(state);
}

export type WithdrawAttemptRecord = {
  id: string;
  state: WithdrawAttemptState;
  terms: WithdrawConfirmation;
  /** Epoch ms. */
  previewExpiresAt: number;
  /** Epoch ms; set with the sign binding. */
  bindingExpiresAt: number | null;
  /** Gate's sign_data timestamp, unchanged. */
  gateTimestamp: number | null;
  /** 0x EIP-712 digest of the validated TypedData. */
  typedDataHash: string | null;
  /** sha256 of the submitted signature (not the signature itself). */
  signatureHash: string | null;
  eventId: string | null;
  gateStatus: number | null;
  /** Epoch ms of the first submit. */
  submittedAt: number | null;
  /**
   * Epoch ms at which the latest send (first or replay) was claimed. That
   * send may be outstanding until `lastSendAt + WITHDRAW_SEND_SETTLE_MS`.
   */
  lastSendAt: number | null;
  createdAt: number;
  /** Opaque row version returned with a successful send claim. */
  sendClaim?: string;
};

export interface WithdrawAttemptStore {
  /** Epoch milliseconds on the store clock. */
  readClock(): Promise<number>;
  /** Remaining dispatch time for this exact claim, checked under the row lock. */
  sendDispatchBudget(authId: string, id: string, claim: string, dispatchWindow: number): Promise<number | null>;
  /** The user's active (non-terminal) attempt, if any. */
  findActive(authId: string): Promise<WithdrawAttemptRecord | null>;
  /** Candidate Gate event IDs already recorded on other attempts for this user. */
  findOtherAttemptEventIds(authId: string, id: string, eventIds: string[]): Promise<string[]>;
  /**
   * Insert a new active attempt. Must fail atomically with
   * `withdraw_pending` (409) when the user already has an active attempt.
   */
  create(authId: string, record: WithdrawAttemptRecord): Promise<WithdrawAttemptRecord>;
  /**
   * Compare-and-set: apply `patch` only when the attempt is still in one of
   * `from` and every condition in `guard` holds (see WithdrawTransitionGuard).
   * Returns the updated record, or null when the condition did not hold.
   * A terminal `patch.state` frees the user's active slot.
   */
  transition(
    authId: string, id: string, from: WithdrawAttemptState[], patch: Partial<WithdrawAttemptRecord>, guard?: WithdrawTransitionGuard,
  ): Promise<WithdrawAttemptRecord | null>;
}

/**
 * Conditions a transition re-checks at the moment of its write. Clock-based
 * conditions use the store's own clock at the write (the database clock for
 * the Prisma store), never a time sampled by the caller before earlier awaits.
 */
export type WithdrawTransitionGuard = {
  /** Still has no Gate event id. */
  noEvent?: boolean;
  /**
   * Claim a send: the sign binding must still be live at the write
   * (`bindingExpiresAt > writeTime`), and the same write records
   * `lastSendAt = writeTime` (and `submittedAt = writeTime` for a first send).
   * Callers must not put `lastSendAt` or `submittedAt` in the patch.
   */
  claimSend?: 'first' | 'replay';
  /** Ms since the latest send claim, using submittedAt for legacy rows. */
  quietFor?: number;
  /** For submitted attempts, also allow this long after the binding expires before discard. */
  bindingQuietFor?: number;
};

export type WithdrawPlatform = <T>(path: string, options?: BrokerRequestOptions) => Promise<T>;

export type WithdrawFlowDeps = {
  authId: string;
  /** The user's registered wallet (lowercase). */
  walletAddress: string;
  /** Server-only MAC key (the Broker secret). Never sent to Gate in a body. */
  secret: string;
  store: WithdrawAttemptStore;
  /** Signed Gate Platform call for this user's wallet. */
  platform: WithdrawPlatform;
  newId?: () => string;
};

/** Gate withdraw/history row (raw, untrusted). */
export type GateWithdrawHistoryRow = {
  event_id?: unknown;
  status?: unknown;
  amount?: unknown;
  token_amount?: unknown;
  asset?: unknown;
  token_symbol?: unknown;
  network?: unknown;
  chain?: unknown;
  created_at?: unknown;
  create_time?: unknown;
  timestamp?: unknown;
};

export type GatePendingWithdrawal = { event_id: string; status: number; amount?: string; asset?: string; network?: string };

/** Client-safe view of the active attempt. Never includes signatures or MACs. */
export type WithdrawAttemptView = {
  attemptId: string;
  state: WithdrawAttemptState;
  confirmation: WithdrawConfirmation;
  previewExpiresAt: number;
  bindingExpiresAt: number | null;
  timestamp: number | null;
  eventId: string | null;
  gateStatus: number | null;
  submitted: boolean;
  /** The original signed payload may still be submitted or replayed. */
  replayable: boolean;
  /** The user may discard this attempt and start a new review. */
  discardable: boolean;
};

export type WithdrawActivity = { attempt: WithdrawAttemptView | null; pending: GatePendingWithdrawal | null };

const PENDING_STATUSES = [10, 11];

/** Latest time a send for this attempt may have started. */
function lastSendStart(record: WithdrawAttemptRecord): number | null {
  const times = [record.submittedAt, record.lastSendAt].filter((time): time is number => time !== null);
  return times.length ? Math.max(...times) : null;
}
/**
 * Clock skew tolerated between our first-submit time and Gate's row time
 * (also covers Gate reporting whole seconds). Anything older is a different,
 * earlier withdrawal and must never close this attempt.
 */
const MATCH_SKEW_MS = 5 * 1000;
/**
 * How long after a send may have started it can still be outstanding: the
 * Broker client's request deadline plus margin for the surrounding store
 * writes. A first send still `submitted` with no event id after this long
 * was lost (crash or timeout) and is treated as unconfirmed.
 */
export const WITHDRAW_SEND_SETTLE_MS = BROKER_REQUEST_TIMEOUT_MS + 10 * 1000;
/**
 * Reserve a full Broker request timeout between POST dispatch and the end
 * of the settle window measured from the claim.
 */
const WITHDRAW_SEND_DISPATCH_BUDGET_MS = WITHDRAW_SEND_SETTLE_MS - BROKER_REQUEST_TIMEOUT_MS;

const withdrawPending = (activity: WithdrawActivity) => Object.assign(
  new GateAccountError(409, 'withdraw_pending', 'A withdrawal is already in progress. Wait for it to finish, or resume it.'),
  { details: activity },
);

const attemptClosed = () => new GateAccountError(
  409,
  'withdraw_attempt_closed',
  'This withdrawal is no longer active. Check its status or review a new withdrawal.',
);

const bindingExpired = () => new GateAccountError(
  409,
  'withdraw_binding_expired',
  'This signed withdrawal can no longer be sent. Check its status, then discard it to review a new one.',
);

const invalid = (code: string, message: string) => new GateAccountError(400, code, message);

function idString(value: unknown): string | null {
  if (typeof value === 'string' && /^[\w-]{1,128}$/.test(value.trim())) return value.trim();
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return null;
}

function historyTime(row: GateWithdrawHistoryRow): number | null {
  for (const raw of [row.created_at, row.create_time, row.timestamp]) {
    const n = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : NaN;
    if (Number.isSafeInteger(n) && n > 0) return n < 1e12 ? n * 1000 : n;
  }
  return null;
}

function pendingView(row: GateWithdrawHistoryRow): GatePendingWithdrawal | null {
  const eventId = idString(row.event_id);
  if (!eventId || typeof row.status !== 'number') return null;
  const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
  return {
    event_id: eventId,
    status: row.status,
    amount: text(row.amount) || text(row.token_amount),
    asset: text(row.asset) || text(row.token_symbol),
    network: text(row.network) || text(row.chain),
  };
}

/**
 * Every row of the user's withdrawal history (bounded). Throws when the
 * history could not be read completely, so callers fail closed.
 */
export async function readWithdrawHistory(platform: WithdrawPlatform): Promise<GateWithdrawHistoryRow[]> {
  const pageSize = 100;
  const rows: GateWithdrawHistoryRow[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const history = await platform<{ items?: unknown; total?: unknown; page_size?: unknown }>(
      'withdraw/history', { query: [['page', String(page)], ['page_size', String(pageSize)]] },
    );
    if (!history || !Array.isArray(history.items)) {
      throw new GateAccountError(502, 'withdraw_history_unavailable', 'Could not check recent withdrawals. Try again shortly.');
    }
    const items = history.items.filter((item): item is GateWithdrawHistoryRow => Boolean(item && typeof item === 'object'));
    rows.push(...items);
    const size = typeof history.page_size === 'number' && history.page_size > 0 ? history.page_size : pageSize;
    if (history.items.length === 0 || (typeof history.total === 'number' ? rows.length >= history.total : history.items.length < size)) {
      return rows;
    }
  }
  throw new GateAccountError(502, 'withdraw_history_unavailable', 'Could not check all recent withdrawals. Try again shortly.');
}

/**
 * A history row that is plausibly this submitted attempt: same asset, network
 * and amount, created at or after the first submit (within a few seconds of
 * skew). Rows without a usable timestamp, asset or network never match.
 */
export function matchesAttemptRow(row: GateWithdrawHistoryRow, record: WithdrawAttemptRecord): boolean {
  if (record.submittedAt === null || !idString(row.event_id)) return false;
  const time = historyTime(row);
  if (time === null || time < record.submittedAt - MATCH_SKEW_MS) return false;
  const amount = typeof row.amount === 'string' ? row.amount : typeof row.token_amount === 'string' ? row.token_amount : null;
  if (!amount || !/^\d+(\.\d+)?$/.test(amount) || compareAmounts(amount, record.terms.amount) !== 0) return false;
  const asset = typeof row.asset === 'string' ? row.asset : typeof row.token_symbol === 'string' ? row.token_symbol : null;
  if (!asset || asset.toUpperCase() !== record.terms.asset.toUpperCase()) return false;
  const network = typeof row.network === 'string' ? row.network : typeof row.chain === 'string' ? row.chain : null;
  return Boolean(network) && network!.toLowerCase() === record.terms.network.toLowerCase();
}

function view(record: WithdrawAttemptRecord, now: number, discardable: boolean): WithdrawAttemptView {
  const signedState = record.state === 'signed' || record.state === 'submitted' || record.state === 'unconfirmed';
  return {
    attemptId: record.id,
    state: record.state,
    confirmation: record.terms,
    previewExpiresAt: record.previewExpiresAt,
    bindingExpiresAt: record.bindingExpiresAt,
    timestamp: record.gateTimestamp,
    eventId: record.eventId,
    gateStatus: record.gateStatus,
    submitted: record.submittedAt !== null,
    replayable: signedState && !record.eventId && record.bindingExpiresAt !== null && record.bindingExpiresAt > now,
    discardable,
  };
}

type Reconciled = { record: WithdrawAttemptRecord | null; pending: GatePendingWithdrawal | null; discardable: boolean };

async function settle(deps: WithdrawFlowDeps, record: WithdrawAttemptRecord, eventId: string, status: number | null): Promise<WithdrawAttemptRecord | null> {
  const state: WithdrawAttemptState | null = status === 20 ? 'succeeded' : status === 30 ? 'failed' : null;
  const from: WithdrawAttemptState[] = [record.state];
  const updated = await deps.store.transition(deps.authId, record.id, from, {
    eventId, gateStatus: status, ...(state ? { state } : record.state === 'unconfirmed' ? { state: 'submitted' as const } : {}),
  }, record.eventId ? undefined : { noEvent: true });
  if (!updated) return deps.store.findActive(deps.authId);
  return isTerminalWithdrawState(updated.state) ? null : updated;
}

/**
 * Bring the active attempt up to date with Gate: settle a known event id
 * by status, link a submitted attempt to a unique unclaimed history row, and close
 * attempts that were never sent to Gate once they expire.
 */
async function reconcile(deps: WithdrawFlowDeps): Promise<Reconciled> {
  const historyStartedAt = await deps.store.readClock();
  const history = await readWithdrawHistory(deps.platform);
  const pendingRow = history.find((row) => typeof row.status === 'number' && PENDING_STATUSES.includes(row.status));
  let pending = pendingRow ? pendingView(pendingRow) : null;
  let record = await deps.store.findActive(deps.authId);
  if (!record) return { record: null, pending, discardable: false };
  const now = await deps.store.readClock();

  let ambiguousMatch = false;
  if (!record.eventId && record.submittedAt !== null) {
    const candidates = history.filter((row) => matchesAttemptRow(row, record!));
    if (candidates.length) {
      // The active slot prevents other attempts from acquiring an event ID
      // while this attempt is active. settle also checks that the slot and
      // event ID have not changed while we read the candidate assignments.
      const claimed = new Set(await deps.store.findOtherAttemptEventIds(
        deps.authId, record.id, candidates.map((row) => idString(row.event_id)!),
      ));
      const matches = candidates.filter((row) => !claimed.has(idString(row.event_id)!));
      ambiguousMatch = matches.length > 1;
      const match = matches.length === 1 ? matches[0] : undefined;
      if (match) {
        record = await settle(deps, record, idString(match.event_id)!, typeof match.status === 'number' ? match.status : null);
        if (!record) return { record: null, pending, discardable: false };
      }
    }
  }

  const eventId = record.eventId;
  if (eventId) {
    const result = await deps.platform<{ status?: unknown }>('withdraw/status', { query: [['event_id', eventId]] });
    const status = result && typeof result.status === 'number' ? result.status : null;
    if (status !== null && (status !== record.gateStatus || status === 20 || status === 30)) {
      record = await settle(deps, record, eventId, status);
      if (!record) return { record: null, pending, discardable: false };
    }
    if (!pending) pending = { event_id: eventId, status: record.gateStatus === null ? 0 : record.gateStatus };
    return { record, pending, discardable: false };
  }

  if (record.submittedAt === null) {
    // Never sent to Gate, so Gate cannot have accepted it.
    const expiresAt = record.state === 'previewed' ? record.previewExpiresAt : record.bindingExpiresAt || record.previewExpiresAt;
    if (expiresAt <= now) {
      const closed = await deps.store.transition(deps.authId, record.id, [record.state], { state: 'expired' });
      if (closed) return { record: null, pending, discardable: false };
      return reconcile(deps);
    }
    return { record, pending, discardable: true };
  }

  const sentAt = lastSendStart(record)!;
  if (record.state === 'submitted') {
    // A first send with no event id is in flight. Only once it can no longer
    // be outstanding is it treated as lost and moved to unconfirmed; it is
    // never discardable from here.
    if (now - sentAt < WITHDRAW_SEND_SETTLE_MS) return { record, pending, discardable: false };
    const lost = await deps.store.transition(
      deps.authId, record.id, ['submitted'], { state: 'unconfirmed' }, { noEvent: true, quietFor: WITHDRAW_SEND_SETTLE_MS },
    );
    if (!lost) return reconcile(deps);
    record = lost;
  }

  // Unconfirmed without a known event: discardable only once the signed
  // payload can no longer be replayed, every claimed send (first or replay)
  // has settled before the history request, and Gate shows nothing in flight.
  const lastSent = lastSendStart(record)!;
  const settledAt = record.bindingExpiresAt === null ? lastSent : Math.max(record.bindingExpiresAt, lastSent);
  const quiet = record.state === 'unconfirmed' && settledAt + WITHDRAW_SEND_SETTLE_MS <= historyStartedAt;
  return { record, pending, discardable: quiet && !pending && !ambiguousMatch };
}

function activity(reconciled: Reconciled, now: number): WithdrawActivity {
  return {
    attempt: reconciled.record ? view(reconciled.record, now, reconciled.discardable) : null,
    pending: reconciled.pending,
  };
}

/** Current active attempt (reconciled with Gate) and any pending Gate withdrawal. */
export async function withdrawActivity(deps: WithdrawFlowDeps): Promise<WithdrawActivity> {
  return activity(await reconcile(deps), await deps.store.readClock());
}

/**
 * Start a new review. Refused with `withdraw_pending` while any attempt is
 * active or Gate shows a pending/confirming withdrawal.
 */
export async function startWithdrawPreview(deps: WithdrawFlowDeps, confirmation: WithdrawConfirmation) {
  const reconciled = await reconcile(deps);
  const now = await deps.store.readClock();
  if (reconciled.record || reconciled.pending) throw withdrawPending(activity(reconciled, now));
  const preview = issueWithdrawPreview(deps.secret, deps.authId, confirmation, now);
  const record = await deps.store.create(deps.authId, {
    id: (deps.newId || randomUUID)(),
    state: 'previewed',
    terms: confirmation,
    previewExpiresAt: preview.expiresAt,
    bindingExpiresAt: null,
    gateTimestamp: null,
    typedDataHash: null,
    signatureHash: null,
    eventId: null,
    gateStatus: null,
    submittedAt: null,
    lastSendAt: null,
    createdAt: now,
  });
  return { ...preview, attemptId: record.id };
}

const ECHO_FIELDS: Array<keyof WithdrawConfirmation> = ['asset', 'network', 'chainId', 'tokenAddress', 'amount', 'destination', 'fee', 'minWithdraw', 'maxPerWithdrawal', 'maxPerDay'];

function sameTerms(a: WithdrawConfirmation, b: WithdrawConfirmation): boolean {
  return ECHO_FIELDS.every((field) => (field === 'amount' ? compareAmounts(a.amount, b.amount) === 0 : a[field] === b[field]));
}

export type WithdrawSignInput = { attemptId?: unknown; confirm?: unknown; confirmation?: unknown; previewToken?: unknown };

/**
 * Fetch Gate's withdraw/sign_data for the active previewed attempt, check
 * it encodes the reviewed terms, then bind it to the attempt. Only one
 * sign_data result is ever bound per attempt.
 */
export async function bindWithdrawSignData(
  deps: WithdrawFlowDeps,
  network: FundingNetwork,
  fresh: WithdrawConfirmation,
  input: WithdrawSignInput,
): Promise<{ attemptId: string; typedData: Eip712TypedData; timestamp: number; signToken: string; expiresAt: number }> {
  const reconciled = await reconcile(deps);
  const now = await deps.store.readClock();
  const record = reconciled.record;
  if (!record && !reconciled.pending) throw attemptClosed();
  if (!record || record.id !== input.attemptId || record.state !== 'previewed' || reconciled.pending) {
    throw withdrawPending(activity(reconciled, now));
  }
  const echo = checkWithdrawEcho(input, fresh);
  if ('error' in echo || !sameTerms(record.terms, fresh)) {
    // Terms changed before anything was signed: close this review so the user can start again.
    await deps.store.transition(deps.authId, record.id, ['previewed'], { state: 'expired' });
    if ('error' in echo) throw invalid(echo.code, echo.error);
    throw invalid('confirmation_changed', 'Withdrawal details changed. Review them again before confirming.');
  }
  if (!verifyWithdrawPreview(deps.secret, deps.authId, record.terms, input.previewToken, now)
    || withdrawPreviewExpiry(deps.secret, deps.authId, record.terms, input.previewToken) !== record.previewExpiresAt) {
    throw invalid('invalid_withdraw_preview', 'This withdrawal review is invalid or expired. Review the details again.');
  }

  const signed = await deps.platform<{ data?: unknown; timestamp?: unknown }>('withdraw/sign_data', {
    method: 'POST', body: withdrawSignDataBody(record.terms),
  });
  const timestamp = signed && typeof signed.timestamp === 'number' && Number.isSafeInteger(signed.timestamp) && signed.timestamp > 0
    ? signed.timestamp : null;
  let typedData: Eip712TypedData;
  let digest: string;
  try {
    if (timestamp === null) throw new Error('Invalid Gate timestamp');
    typedData = decodeTypedDataHex(signed.data);
    if (!matchesWithdrawTypedData(typedData, record.terms, network)
      || !matchesWithdrawTypedDataExtras(typedData, record.terms, network, timestamp)) {
      throw new Error('Terms mismatch');
    }
    digest = bytesToHex(hashTypedData(typedData));
  } catch {
    throw new GateAccountError(502, 'gate_withdraw_terms_mismatch', 'Gate returned signing data that could not be matched to your withdrawal.');
  }

  const expiresAt = now + WITHDRAW_SIGN_TTL_MS;
  const bound = await deps.store.transition(deps.authId, record.id, ['previewed'], {
    state: 'signed', gateTimestamp: timestamp, typedDataHash: digest, bindingExpiresAt: expiresAt,
  });
  if (!bound) throw withdrawPending(activity(await reconcile(deps), await deps.store.readClock()));
  const binding: WithdrawSignBinding = { attemptId: record.id, confirmation: record.terms, timestamp, typedDataHash: digest, expiresAt };
  return { attemptId: record.id, typedData, timestamp, signToken: issueWithdrawSignToken(deps.secret, deps.authId, binding), expiresAt };
}

export type WithdrawSubmitInput = WithdrawSignInput & { signToken?: unknown; timestamp?: unknown; signature?: unknown };

/** Upstream Idempotency-Key derived from the bound attempt, never from the client. */
export function withdrawIdempotencyKey(attemptId: string): string {
  return createHash('sha256').update(`gate-withdraw-submit-v1\n${attemptId}`, 'utf8').digest('hex');
}

function signatureHash(signature: { r: string; s: string; v: number }): string {
  return createHash('sha256').update(`${signature.r}${signature.s}${signature.v}`.toLowerCase(), 'utf8').digest('hex');
}

/** Gate refused this withdrawal outright; it was not created and will not be. */
function isDefinitiveRejection(error: unknown): boolean {
  return isGateBrokerError(error) && error.status >= 400 && error.status < 500
    && ![401, 403, 408, 409, 425, 429].includes(error.status);
}

export type WithdrawSubmitResult = { attemptId: string; success: boolean; event_id?: string; state: WithdrawAttemptState };

/**
 * Submit (or replay) the bound attempt. The confirmation, timestamp and
 * signature must match what was bound at sign_data, and the signature must
 * recover to the registered wallet over the bound EIP-712 digest. Terms are
 * the bound ones: a later fee or limit change does not block a replay.
 */
export async function submitBoundWithdrawal(deps: WithdrawFlowDeps, input: WithdrawSubmitInput): Promise<WithdrawSubmitResult> {
  const now = await deps.store.readClock();
  const record = await deps.store.findActive(deps.authId);
  if (!record || record.id !== input.attemptId || !['signed', 'submitted', 'unconfirmed'].includes(record.state)) throw attemptClosed();
  if (record.eventId) return { attemptId: record.id, success: true, event_id: record.eventId, state: record.state };
  if (record.gateTimestamp === null || !record.typedDataHash || record.bindingExpiresAt === null) throw attemptClosed();

  const binding: WithdrawSignBinding = {
    attemptId: record.id, confirmation: record.terms, timestamp: record.gateTimestamp,
    typedDataHash: record.typedDataHash, expiresAt: record.bindingExpiresAt,
  };
  if (!verifyWithdrawSignToken(deps.secret, deps.authId, binding, input.signToken, now)) {
    if (record.bindingExpiresAt <= now) throw bindingExpired();
    throw invalid('invalid_withdraw_binding', 'This withdrawal signature request is invalid. Review the withdrawal again.');
  }
  if (input.timestamp !== record.gateTimestamp) throw invalid('invalid_withdrawal', 'The timestamp does not match the signed withdrawal.');
  const echo = checkWithdrawEcho(input, record.terms);
  if ('error' in echo) throw invalid(echo.code, echo.error);
  if (withdrawPreviewExpiry(deps.secret, deps.authId, record.terms, input.previewToken) !== record.previewExpiresAt) {
    throw invalid('invalid_withdraw_preview', 'This withdrawal review is invalid. Review the details again.');
  }
  const signature = splitSignature(input.signature);
  if (!signature || recoverAddressFromDigest(hexToBytes(record.typedDataHash), input.signature) !== deps.walletAddress
    || record.terms.destination !== deps.walletAddress) {
    throw invalid('invalid_withdrawal_signature', 'The signature does not match your trading wallet and this withdrawal.');
  }
  const sigHash = signatureHash(signature);
  if (record.signatureHash && record.signatureHash !== sigHash) {
    throw invalid('withdraw_signature_changed', 'Retry with the original signature for this withdrawal.');
  }

  // First send: the only send whose definitive rejection may close the attempt.
  // A replay (after a send whose outcome is unknown) first marks the attempt
  // unconfirmed, so a rejection racing in from an earlier send cannot fail it.
  //
  // The store claims the send in one compare-and-set that checks the binding
  // against its own clock at the write and records that same write time as
  // `lastSendAt` (and `submittedAt` on a first send). A request admitted just
  // before expiry whose write lands after it claims nothing and sends
  // nothing, and a slow write cannot backdate the settle window that discard
  // and reconcile rely on.
  const first = record.state === 'signed' && record.submittedAt === null;
  const sending = first
    ? await deps.store.transition(deps.authId, record.id, ['signed'], {
      state: 'submitted', signatureHash: sigHash,
    }, { noEvent: true, claimSend: 'first' })
    : await deps.store.transition(deps.authId, record.id, ['submitted', 'unconfirmed'], {
      state: 'unconfirmed', signatureHash: sigHash,
    }, { noEvent: true, claimSend: 'replay' });
  if (!sending) {
    const current = await deps.store.findActive(deps.authId);
    if (!current || current.id !== record.id) throw attemptClosed();
    if (current.eventId) return { attemptId: current.id, success: true, event_id: current.eventId, state: current.state };
    // Another request sent it first (a concurrent first send): retry once as a replay.
    if (first && !(current.state === 'signed' && current.submittedAt === null)) return submitBoundWithdrawal(deps, input);
    // Otherwise the binding had expired by the time of the write: nothing was claimed or sent.
    throw bindingExpired();
  }
  const sentFrom: WithdrawAttemptState = first ? 'submitted' : 'unconfirmed';
  let result: { success?: unknown; event_id?: unknown };
  try {
    result = await deps.platform('withdraw/submit', {
      method: 'POST', idempotencyKey: withdrawIdempotencyKey(record.id),
      body: withdrawSubmitBody(record.terms, signature, record.gateTimestamp),
      dispatchBudget: () => sending.sendClaim === undefined
        ? Promise.resolve(null)
        : deps.store.sendDispatchBudget(deps.authId, record.id, sending.sendClaim, WITHDRAW_SEND_DISPATCH_BUDGET_MS),
    });
  } catch (error) {
    if (isBrokerDispatchDeadlineError(error)) {
      // Not sent, but claimed: keep it unconfirmed (never fail-close) so the
      // settle window from the claim still applies before any discard.
      if (first) await deps.store.transition(deps.authId, record.id, ['submitted'], { state: 'unconfirmed' }, { noEvent: true });
      throw bindingExpired();
    }
    if (first && isDefinitiveRejection(error)) {
      // Only a first send still `submitted` with no event id may fail; an
      // event id stored by another response is settled by its status instead.
      const failed = await deps.store.transition(deps.authId, record.id, ['submitted'], { state: 'failed' }, { noEvent: true });
      if (!failed) {
        const current = await deps.store.findActive(deps.authId);
        if (current && current.id === record.id && current.eventId) {
          return { attemptId: record.id, success: true, event_id: current.eventId, state: current.state };
        }
      }
    } else {
      // Indeterminate, or a replay refused after an earlier send's outcome
      // was lost: keep the attempt replayable and match it from history.
      await deps.store.transition(deps.authId, record.id, [sentFrom], { state: 'unconfirmed' }, { noEvent: true });
    }
    throw mapGateError(error);
  }
  const eventId = idString(result && result.event_id);
  if (result && result.success === true && eventId) {
    const stored = await deps.store.transition(
      deps.authId, record.id, ['submitted', 'unconfirmed'], { state: 'submitted', eventId, gateStatus: 10 }, { noEvent: true },
    );
    if (!stored) {
      const current = await deps.store.findActive(deps.authId);
      if (current && current.id === record.id && current.eventId) {
        return { attemptId: record.id, success: true, event_id: current.eventId, state: current.state };
      }
    }
    return { attemptId: record.id, success: true, event_id: eventId, state: 'submitted' };
  }
  // Accepted without an event id, or an unreadable answer: keep for replay and history matching.
  await deps.store.transition(deps.authId, record.id, [sentFrom], { state: 'unconfirmed' }, { noEvent: true });
  return { attemptId: record.id, success: false, state: 'unconfirmed' };
}

/**
 * Discard the active attempt so a new review can start. Allowed when it was
 * never sent to Gate, or when it can no longer be replayed and Gate shows
 * nothing pending and no matching withdrawal.
 */
export async function discardWithdrawAttempt(deps: WithdrawFlowDeps, input: { attemptId?: unknown }): Promise<WithdrawActivity> {
  const reconciled = await reconcile(deps);
  const record = reconciled.record;
  if (!record) return activity(reconciled, await deps.store.readClock());
  if (record.id !== input.attemptId || !reconciled.discardable) {
    throw Object.assign(
      new GateAccountError(409, 'withdraw_not_discardable', 'This withdrawal may still be processing. Wait for its status before starting a new one.'),
      { details: activity(reconciled, await deps.store.readClock()) },
    );
  }
  // Never close an attempt that gained a Gate event id, or whose latest send
  // could still be outstanding, since it was checked.
  const closed = await deps.store.transition(
    deps.authId, record.id, [record.state], { state: 'discarded' },
    { noEvent: true, quietFor: WITHDRAW_SEND_SETTLE_MS, bindingQuietFor: WITHDRAW_SEND_SETTLE_MS },
  );
  if (!closed) throw withdrawPending(activity(await reconcile(deps), await deps.store.readClock()));
  return activity(await reconcile(deps), await deps.store.readClock());
}
