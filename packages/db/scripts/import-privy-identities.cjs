#!/usr/bin/env node
/*
 * OPTIONAL, run by hand only. Pre-links accounts created under the
 * previous identity vendor (User.authId = 'did:privy:...') to Backspace's
 * own sign-in, from an exported JSON file of those users. No network calls:
 * it only reads the file and writes AuthPrincipal / AuthIdentity rows.
 *
 * Why: sign-in already links an existing account by VERIFIED email
 * (Private.email). This script covers people whose email was hidden or
 * differs, e.g. Apple "Hide My Email" users, by recording their Apple /
 * Google subject ids up front.
 *
 * Input: a JSON array of users (or { "users": [...] } / { "data": [...] }):
 *   {
 *     "id": "did:privy:abc",                       // or "did"
 *     "linked_accounts": [                         // or "linkedAccounts"
 *       { "type": "email", "address": "a@b.co", "verified": true },
 *       { "type": "google_oauth", "subject": "1234", "email": "a@gmail.com" },
 *       { "type": "apple_oauth", "subject": "000123.abc.4567", "email": "x@privaterelay.appleid.com" }
 *     ]
 *   }
 *
 * IMPORTANT: Apple `sub` values are scoped to the Apple developer team.
 * Only import apple_oauth subjects if the old sign-in used Backspace's own
 * Apple team (custom Apple credentials); otherwise pass --skip-apple.
 * Google `sub` is stable per Google account across OAuth clients.
 *
 * What it does, per user whose DID exists as a User.authId (others are
 * skipped):
 *   - creates AuthPrincipal { id: DID } if missing (email = a verified email account
 *     with verified=true or a verification timestamp, lowercased);
 *   - creates AuthIdentity rows for email / google / apple accounts that
 *     are not linked yet. An identity already linked to a different
 *     principal is reported and left alone.
 * Never modifies or deletes User rows or existing auth rows. Idempotent.
 *
 * Usage (dry run by default; --apply writes):
 *   node packages/db/scripts/import-privy-identities.cjs export.json
 *   node packages/db/scripts/import-privy-identities.cjs export.json --apply [--skip-apple]
 */
const fs = require('fs');
const { PrismaClient } = require('@prisma/client');

function lower(value) {
  return typeof value === 'string' && value.includes('@') ? value.trim().toLowerCase() : null;
}

/** Normalizes one exported user into { did, email, identities[] }. Exported for tests/reuse. */
function planUser(raw, { skipApple = false } = {}) {
  const did = typeof raw?.id === 'string' ? raw.id : typeof raw?.did === 'string' ? raw.did : null;
  if (!did || !did.startsWith('did:privy:')) return null;
  const accounts = Array.isArray(raw.linked_accounts) ? raw.linked_accounts : Array.isArray(raw.linkedAccounts) ? raw.linkedAccounts : [];
  let email = null;
  const identities = [];
  for (const account of accounts) {
    const type = account?.type;
    const verified = account?.email_verified === true || account?.emailVerified === true ||
      (type === 'email' && (account.verified === true || Boolean(account.verified_at || account.verifiedAt)));
    if (type === 'email' && verified && lower(account.address)) {
      email = email ?? lower(account.address);
      identities.push({ provider: 'email', subject: lower(account.address), email: lower(account.address), emailVerified: true });
    } else if (type === 'google_oauth' && typeof account.subject === 'string' && account.subject) {
      identities.push({ provider: 'google', subject: account.subject, email: lower(account.email), emailVerified: verified && Boolean(lower(account.email)) });
    } else if (type === 'apple_oauth' && typeof account.subject === 'string' && account.subject && !skipApple) {
      identities.push({ provider: 'apple', subject: account.subject, email: lower(account.email), emailVerified: verified && Boolean(lower(account.email)) });
    }
  }
  return identities.length ? { did, email, identities } : null;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  const apply = args.includes('--apply');
  const skipApple = args.includes('--skip-apple');
  if (!file) {
    console.error('usage: import-privy-identities.cjs <export.json> [--apply] [--skip-apple]');
    process.exit(2);
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.users) ? parsed.users : Array.isArray(parsed.data) ? parsed.data : [];
  const prisma = new PrismaClient();
  const stats = { users: list.length, noUser: 0, principalsCreated: 0, identitiesCreated: 0, identitiesExisting: 0, conflicts: 0, invalid: 0 };
  try {
    for (const raw of list) {
      const plan = planUser(raw, { skipApple });
      if (!plan) { stats.invalid += 1; continue; }
      const user = await prisma.user.findUnique({ where: { authId: plan.did }, select: { id: true } });
      if (!user) { stats.noUser += 1; continue; }

      const principal = await prisma.authPrincipal.findUnique({ where: { id: plan.did }, select: { id: true } });
      const pending = [];
      for (const identity of plan.identities) {
        if (pending.some(row => row.provider === identity.provider && row.providerSubject === identity.subject)) continue;
        if (identity.provider === 'email') {
          const owner = await prisma.authPrincipal.findFirst({ where: { email: identity.subject }, select: { id: true } });
          if (owner && owner.id !== plan.did) {
            stats.conflicts += 1;
            continue;
          }
        }
        const existing = await prisma.authIdentity.findUnique({
          where: { provider_providerSubject: { provider: identity.provider, providerSubject: identity.subject } },
          select: { principalId: true },
        });
        if (existing) {
          if (existing.principalId === plan.did) stats.identitiesExisting += 1;
          else {
            stats.conflicts += 1;
            console.warn(`conflict: ${identity.provider} identity already linked to another principal (user ${user.id})`);
          }
          continue;
        }
        pending.push({ provider: identity.provider, providerSubject: identity.subject, email: identity.email, emailVerified: identity.emailVerified });
      }
      // All subjects may already belong to other accounts. Never reserve a DID
      // without a login, even if an identity insert races or fails.
      if (!pending.length) continue;
      stats.identitiesCreated += pending.length;
      if (!principal) stats.principalsCreated += 1;
      if (!apply) continue;
      if (principal) {
        await prisma.authIdentity.createMany({ data: pending.map(identity => ({ ...identity, principalId: plan.did })) });
      } else {
        const email = pending.find(identity => identity.provider === 'email')?.email ?? null;
        await prisma.authPrincipal.create({
          data: { id: plan.did, email, emailVerified: Boolean(email), identities: { create: pending } },
        });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
  console.log(`${apply ? 'APPLIED' : 'DRY RUN (pass --apply to write)'}:`, stats);
}

if (require.main === module) {
  main().catch((error) => { console.error(error); process.exit(1); });
}

module.exports = { planUser };
