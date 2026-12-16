// Pure settings helpers (no React Native imports) so `node --test` can cover them.

/** Same URLs as web `apps/web/src/utils/constants.ts` (TOS_URL, PRIVACY_URL). */
export const TERMS_URL = 'https://www.backspacethat.com/terms-conditions';
export const PRIVACY_URL = 'https://www.backspacethat.com/privacy';

/** Web `SUPPORT_EMAIL@EMAIL_DOMAIN`. */
export const SUPPORT_EMAIL = 'support@backspacethat.com';

/**
 * The account-removal email, as on web `pages/settings/security.tsx`: subject "Account removal" and the
 * account id in the body. Web uses the numeric User id; native falls back to the user uuid when the id is
 * not in the profile response.
 */
export function accountDeletionMailto(accountId: string | null | undefined): string {
  const subject = encodeURIComponent('Account removal');
  const body = encodeURIComponent(`Account id: ${accountId ?? ''}`);
  return `mailto:${SUPPORT_EMAIL}?subject=${subject}&body=${body}`;
}

/** `0x1234…abcd` for long addresses; short strings are returned unchanged. */
export function shortAddress(address: string, head = 6, tail = 4): string {
  const trimmed = address.trim();
  if (trimmed.length <= head + tail + 1) return trimmed;
  return `${trimmed.slice(0, head)}…${trimmed.slice(-tail)}`;
}

const CHAIN_LABELS: Record<string, string> = {
  evm: 'EVM',
  ethereum: 'Ethereum',
  base: 'Base',
  polygon: 'Polygon',
  arbitrum: 'Arbitrum',
  optimism: 'Optimism',
  solana: 'Solana',
};

/** Human label for a Wallet.chain value (free-form on the server). */
export function chainLabel(chain: string): string {
  const key = chain.trim().toLowerCase();
  if (CHAIN_LABELS[key]) return CHAIN_LABELS[key];
  if (!key) return 'Wallet';
  return key.charAt(0).toUpperCase() + key.slice(1);
}

export type DisplayWallet = { key: string; chain: string; address: string; embedded: boolean; primary: boolean };
type WalletLike = { uuid: string; chain: string; address: string; custodial?: boolean; isPrimary?: boolean };

/**
 * Wallet rows for display: primary trading address first (case-insensitive match with
 * /users/me/primary-wallet, falling back to the row's isPrimary flag), then embedded, then the rest,
 * with duplicate chain+address rows removed.
 *
 * `tradingAddress` is the registered Gate trading account (GET /native/markets/account): the user's Coinbase
 * CDP embedded EVM wallet, stored in GateAccount rather than Wallet. It is added as an embedded EVM row
 * unless a stored wallet already has that address (then that row is marked embedded instead).
 */
export function displayWallets(wallets: readonly WalletLike[], primaryAddress: string | null | undefined, tradingAddress?: string | null): DisplayWallet[] {
  const primary = primaryAddress?.trim().toLowerCase() || null;
  const trading = tradingAddress?.trim() || null;
  const seen = new Set<string>();
  const rows: DisplayWallet[] = [];
  const isPrimary = (address: string, flag: boolean) => (primary ? address.toLowerCase() === primary : flag);
  for (const wallet of wallets) {
    const address = wallet.address.trim();
    if (!address) continue;
    const dedupe = `${wallet.chain.toLowerCase()}:${address.toLowerCase()}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const isTrading = Boolean(trading && address.toLowerCase() === trading.toLowerCase());
    rows.push({
      key: wallet.uuid,
      chain: wallet.chain,
      address,
      embedded: Boolean(wallet.custodial) || isTrading,
      primary: isPrimary(address, Boolean(wallet.isPrimary)),
    });
  }
  if (trading && !rows.some((row) => row.address.toLowerCase() === trading.toLowerCase())) {
    rows.push({ key: `trading:${trading.toLowerCase()}`, chain: 'evm', address: trading, embedded: true, primary: isPrimary(trading, false) });
  }
  const rank = (row: DisplayWallet) => (row.primary ? 0 : row.embedded ? 1 : 2);
  return rows.map((row, index) => ({ row, index })).sort((a, b) => rank(a.row) - rank(b.row) || a.index - b.index).map(({ row }) => row);
}

/** Web profile limits (settings/account): display name up to 50 characters, bio up to 300. */
export const MAX_NAME_LENGTH = 50;
export const MAX_BIO_LENGTH = 300;

export type ProfileDraft = { name: string; bio: string };
export type ProfileDraftErrors = Partial<Record<keyof ProfileDraft, string>>;

export function validateProfileDraft(draft: ProfileDraft): ProfileDraftErrors {
  const errors: ProfileDraftErrors = {};
  const name = draft.name.trim();
  if (!name) errors.name = 'Enter a display name.';
  else if (name.length > MAX_NAME_LENGTH) errors.name = `Use ${MAX_NAME_LENGTH} characters or fewer.`;
  if (draft.bio.trim().length > MAX_BIO_LENGTH) errors.bio = `Use ${MAX_BIO_LENGTH} characters or fewer.`;
  return errors;
}

/** Only the trimmed fields that changed, so saving an untouched form sends nothing. */
export function profileChanges(initial: ProfileDraft, draft: ProfileDraft): Partial<ProfileDraft> {
  const changes: Partial<ProfileDraft> = {};
  const name = draft.name.trim();
  const bio = draft.bio.trim();
  if (name !== initial.name.trim()) changes.name = name;
  if (bio !== initial.bio.trim()) changes.bio = bio;
  return changes;
}

/** "1.0.0 (42)", "1.0.0", or "Unknown" when nothing is known. */
export function versionLabel(version: string | null | undefined, build: string | null | undefined): string {
  const v = version?.trim();
  const b = build?.trim();
  if (v && b && b !== v) return `${v} (${b})`;
  return v || (b ? `Build ${b}` : 'Unknown');
}
