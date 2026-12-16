/** Query keys for settings data. Kept beside the feature so the shared key file stays untouched. */
export const settingsQueryKeys = {
  wallets: ['settings', 'wallets'] as const,
  primaryWallet: ['settings', 'primary-wallet'] as const,
};
