// Maps a verified login (Apple / Google / email code, later X) to an
// AuthPrincipal, linking existing accounts by VERIFIED email only.
//
// Order:
//   1. Known identity (provider, subject) → its principal.
//   2. Verified email matches an email identity or principal → link the identity to it.
//   3. Verified email matches a User's Private.email (case-insensitive) →
//      this is an account from before first-party auth (User.authId is a
//      'did:privy:...' DID or a legacy Firebase UID). Create the
//      principal whose id IS that User.authId and link the identity, so the
//      User row keeps working without rewriting authId.
//   4. Otherwise a new principal 'bs_' + uuid.
// An unverified email never links to anything.

import { randomUUID } from 'crypto';
import { AuthError } from './errors';

export type IdentityProvider = 'apple' | 'google' | 'email' | 'x';

export type IdentityInput = {
  provider: IdentityProvider;
  subject: string;
  email: string | null;
  emailVerified: boolean;
};

export type PrincipalRecord = { id: string; email: string | null; emailVerified: boolean; disabledAt: Date | null };
export type ExistingUserMatch = { userId: string; authId: string };

export interface LinkStore {
  isPendingGoogleSignup(id: string): Promise<boolean>;
  transferGoogleSignup(from: string, to: string): Promise<void>;
  findIdentity(provider: string, subject: string): Promise<{ principalId: string } | null>;
  touchIdentity(provider: string, subject: string, data: { email: string | null; emailVerified: boolean; now: Date }): Promise<void>;
  findPrincipal(id: string): Promise<PrincipalRecord | null>;
  /** Principal whose verified email equals `email`. */
  findPrincipalByEmail(email: string): Promise<PrincipalRecord | null>;
  /** Users whose Private.email equals `email` case-insensitively (at most 2 needed). */
  findUsersByPrivateEmail(email: string): Promise<ExistingUserMatch[]>;
  createPrincipal(data: { id: string; email: string | null; emailVerified: boolean; now: Date }): Promise<PrincipalRecord>;
  setPrincipalEmail(id: string, email: string): Promise<void>;
  createIdentity(data: { principalId: string; provider: string; subject: string; email: string | null; emailVerified: boolean; now: Date }): Promise<void>;
  /** Audit hook: an existing User was linked to a first-party principal. */
  recordExistingUserLink?(data: ExistingUserMatch & { principalId: string; provider: string }): Promise<void>;
}

export type LinkResult = {
  principal: PrincipalRecord;
  created: boolean;
  via: 'identity' | 'principal_email' | 'user_email' | 'new';
};

export function newPrincipalId(): string {
  return 'bs_' + randomUUID();
}

function assertEnabled(principal: PrincipalRecord): PrincipalRecord {
  if (principal.disabledAt) throw new AuthError('account_disabled', 403, 'This account is disabled. Contact support.');
  return principal;
}

// An import can pre-link a hidden-email social subject before email recovery.
function canClaimLegacy(id: string, principal: PrincipalRecord | null) {
  if (id.startsWith('bs_')) return false;
  return !principal || (id.startsWith('did:privy:') && (!principal.emailVerified || !principal.email));
}

function emailConflict() {
  return new AuthError('email_conflict', 409, 'This email is linked to an existing account. Use your original sign-in method or contact support to recover the account.');
}

async function emailOwnership(store: LinkStore, email: string) {
  const identity = await store.findIdentity('email', email);
  const principal = await store.findPrincipalByEmail(email);
  const users = await store.findUsersByPrivateEmail(email);
  if (users.length > 1) {
    throw new AuthError('ambiguous_account', 409, 'More than one Backspace account uses this email. Contact support to sign in.');
  }
  const ownerId = identity?.principalId ?? principal?.id;
  const match = users[0];
  if (ownerId && ((principal && principal.id !== ownerId) || (match && match.authId !== ownerId))) {
    throw emailConflict();
  }
  return { identity, principal, ownerId, match };
}

export async function resolvePrincipal(
  store: LinkStore,
  identity: IdentityInput,
  options: { now?: Date; makeId?: () => string } = {},
): Promise<LinkResult> {
  const now = options.now ?? new Date();
  if (!identity.subject) throw new AuthError('invalid_identity', 400, 'Sign-in could not be verified.');
  const email = identity.email ? identity.email.trim().toLowerCase() : null;
  const verifiedEmail = identity.emailVerified && email ? email : null;

  const existing = await store.findIdentity(identity.provider, identity.subject);
  if (existing && identity.provider === 'email' && verifiedEmail) {
    const { ownerId } = await emailOwnership(store, verifiedEmail);
    if (ownerId !== existing.principalId) throw emailConflict();
  }
  if (existing) {
    const principal = await store.findPrincipal(existing.principalId);
    if (!principal) throw new AuthError('invalid_identity', 500, 'Sign-in could not be completed.');
    assertEnabled(principal);
    if ((!principal.emailVerified || !principal.email) && verifiedEmail) {
      try {
        await checkEmailOwnership(store, principal, verifiedEmail);
      } catch (error) {
        if (!(error instanceof AuthError) || error.code !== 'email_conflict') throw error;
        // Keep the known subject signed in without exposing the disputed address.
        await store.touchIdentity(identity.provider, identity.subject, { email: null, emailVerified: false, now });
        return { principal, created: false, via: 'identity' };
      }
      await store.setPrincipalEmail(principal.id, verifiedEmail);
      principal.email = verifiedEmail;
      principal.emailVerified = true;
    }
    await store.touchIdentity(identity.provider, identity.subject, { email, emailVerified: identity.emailVerified, now });
    return { principal, created: false, via: 'identity' };
  }

  const link = async (principal: PrincipalRecord, via: LinkResult['via'], created: boolean): Promise<LinkResult> => {
    assertEnabled(principal);
    try {
      await store.createIdentity({ principalId: principal.id, provider: identity.provider, subject: identity.subject, email, emailVerified: identity.emailVerified, now });
    } catch (error) {
      // A concurrent first sign-in with the same identity won; use its link.
      const raced = await store.findIdentity(identity.provider, identity.subject);
      if (!raced) throw error;
      const racedPrincipal = await store.findPrincipal(raced.principalId);
      if (!racedPrincipal) throw error;
      return { principal: assertEnabled(racedPrincipal), created: false, via: 'identity' };
    }
    if ((!principal.emailVerified || !principal.email) && verifiedEmail) {
      await store.setPrincipalEmail(principal.id, verifiedEmail);
      principal.email = verifiedEmail;
      principal.emailVerified = true;
    }
    return { principal, created, via };
  };

  if (verifiedEmail) {
    const { ownerId, principal: byEmail, match } = await emailOwnership(store, verifiedEmail);
    if (ownerId) {
      // Imported email identities can be aliases. Preserve the verified primary address.
      const owner = byEmail ?? await store.findPrincipal(ownerId);
      if (!owner) throw emailConflict();
      return link(owner, 'principal_email', false);
    }

    // Legacy Private.email came from the previous provider's verified identity.
    const prior = match?.authId ? await store.findPrincipal(match.authId) : null;
    if (match) {
      if (!match.authId || !canClaimLegacy(match.authId, prior)) throw emailConflict();
      const principal = prior ?? await store.createPrincipal({ id: match.authId, email: verifiedEmail, emailVerified: true, now });
      const result = await link(principal, 'user_email', !prior);
      if (result.via === 'user_email' && store.recordExistingUserLink) {
        await store.recordExistingUserLink({ ...match, principalId: principal.id, provider: identity.provider });
      }
      return result;
    }
  }

  const principal = await store.createPrincipal({
    id: (options.makeId ?? newPrincipalId)(),
    email: verifiedEmail,
    emailVerified: Boolean(verifiedEmail),
    now,
  });
  return link(principal, 'new', true);
}

/** Called after a principal-bound OTP was consumed, inside a serializable transaction. */
export async function linkVerifiedEmail(store: LinkStore, id: string, email: string) {
  const principal = await store.findPrincipal(id);
  if (!principal) throw new AuthError('invalid_session', 401, 'Sign in again.');
  assertEnabled(principal);
  email = email.trim().toLowerCase();
  // Only a profileless Google signup may switch principals after OTP proof.
  // Keep existing account conflicts intact and reuse normal legacy claim auditing.
  if (id.startsWith('bs_') && !principal.email && !principal.emailVerified &&
      await store.isPendingGoogleSignup(id) && !await store.findIdentity('email', email) &&
      !await store.findPrincipalByEmail(email)) {
    const matches = await store.findUsersByPrivateEmail(email);
    const legacyId = matches.length === 1 && matches[0]?.authId;
    if (legacyId && canClaimLegacy(legacyId, await store.findPrincipal(legacyId))) {
      const claimed = await resolvePrincipal(store, { provider: 'email', subject: email, email, emailVerified: true });
      if (claimed.via !== 'user_email' || claimed.principal.id !== legacyId) {
        throw new AuthError('email_conflict', 409, 'Sign in with email to recover this account.');
      }
      await store.transferGoogleSignup(id, legacyId);
      return { id: legacyId, email };
    }
  }
  const identity = await checkEmailOwnership(store, principal, email);
  const data = { email, emailVerified: true, now: new Date() };
  if (identity) await store.touchIdentity('email', email, data);
  else await store.createIdentity({ ...data, principalId: id, provider: 'email', subject: email });
  await store.setPrincipalEmail(id, email);
  return { id, email };
}

async function checkEmailOwnership(store: LinkStore, principal: PrincipalRecord, email: string) {
  const { identity, ownerId, match } = await emailOwnership(store, email);
  if ((ownerId && ownerId !== principal.id) || (match && match.authId !== principal.id) ||
      (principal.emailVerified && principal.email && principal.email !== email)) {
    throw emailConflict();
  }
  return identity;
}
