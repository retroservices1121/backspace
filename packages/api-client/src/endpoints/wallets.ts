import type { ApiClient } from '../client';
import { primaryWalletSchema, walletListSchema, type Wallet } from '../schemas/wallet';

/** GET /wallets: the caller's stored wallets, primary first. Read-only. */
export function getWallets(client: ApiClient): Promise<Wallet[]> {
  return client.request('/wallets', { schema: walletListSchema });
}

/** GET /users/me/primary-wallet: the caller's preferred trading wallet address (lowercased EVM), or null. */
export async function getPrimaryWalletAddress(client: ApiClient): Promise<string | null> {
  const { address } = await client.request('/users/me/primary-wallet', { schema: primaryWalletSchema });
  return address;
}
