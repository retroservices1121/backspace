// Single entry point for wallet access across the app.
//
// Application code imports useWallet() from here, never a wallet SDK
// directly. The active provider is the Coinbase CDP embedded wallet with
// Backspace's own sign-in (providers/cdp.ts). Swapping providers is a
// deliberate engineering change, not an env var.

import { useCdpWalletProvider } from './providers/cdp';
import type { WalletProvider } from './types';

export function useWallet(): WalletProvider {
  return useCdpWalletProvider();
}
