// CDP implementation of WalletProvider.
//
// Sign-in is Backspace's own session (lib/auth/client.ts). The embedded
// wallet is a Coinbase CDP EOA opened with CDP custom auth: CDP gets a
// short-lived JWT from /api/native/markets/cdp/token whose subject is the
// caller's User.uuid, so the same CDP wallet is used on web and native.
// The wallet is opened on demand (openGateCdpWallet in ./cdpGate.ts, e.g.
// from the funding panel); once open it shows up here as the embedded EVM
// wallet.
//
// Not available on web (no third-party wallet stack is mounted):
//   - external wallets (MetaMask etc.): evmWallets lists only the CDP
//     embedded wallet.
//   - Solana: embeddedSolanaWallet is null and provisionSolana() rejects
//     with a clear message, so Dflow swaps are disabled gracefully.

import { useCallback, useEffect, useMemo, useState } from 'react';
import { getAccessToken, signOut, useSession } from '@src/lib/auth/client';
import type { GateWalletSigner } from '@backspace/markets';

import type { EvmWallet, SolanaWallet, WalletProvider, WalletUser } from '../types';

export const SOLANA_UNAVAILABLE_MESSAGE = 'Solana swaps are not available on the web app yet.';

// ─── Opened CDP wallet (module state shared with cdpGate) ────────────
let openedWallet: GateWalletSigner | null = null;
const walletListeners = new Set<() => void>();

export function setOpenedCdpWallet(wallet: GateWalletSigner | null): void {
  openedWallet = wallet;
  walletListeners.forEach((listener) => listener());
}

function useOpenedCdpWallet(): GateWalletSigner | null {
  const [wallet, setWallet] = useState<GateWalletSigner | null>(openedWallet);
  useEffect(() => {
    setWallet(openedWallet);
    const listener = () => setWallet(openedWallet);
    walletListeners.add(listener);
    return () => { walletListeners.delete(listener); };
  }, []);
  return wallet;
}

function unsupported(what: string): never {
  throw new Error(`${what} is not supported by the Backspace embedded wallet on web.`);
}

export function useCdpWalletProvider(): WalletProvider {
  const session = useSession();
  const cdpWallet = useOpenedCdpWallet();

  const user: WalletUser | null = useMemo(
    () => (session.principal ? { id: session.principal.id, email: session.principal.email } : null),
    [session.principal],
  );

  const embeddedEvmWallet: EvmWallet | null = useMemo(() => {
    if (!cdpWallet) return null;
    return {
      address: cdpWallet.address.toLowerCase(),
      source: 'embedded',
      clientType: 'cdp',
      getEthersSigner: async () => unsupported('An ethers signer'),
      getEthereumProvider: async () => unsupported('An EIP-1193 provider'),
      switchChain: async () => undefined,
    };
  }, [cdpWallet]);

  const evmWallets = useMemo(() => (embeddedEvmWallet ? [embeddedEvmWallet] : []), [embeddedEvmWallet]);
  const solanaWallets: SolanaWallet[] = useMemo(() => [], []);

  const provisionSolana = useCallback(async (): Promise<SolanaWallet> => {
    throw new Error(SOLANA_UNAVAILABLE_MESSAGE);
  }, []);

  const login = useCallback(() => {
    if (typeof window !== 'undefined') window.location.href = '/auth/login';
  }, []);

  const logout = useCallback(async () => {
    setOpenedCdpWallet(null);
    try {
      const cdp = await import('@coinbase/cdp-core');
      await cdp.signOut().catch(() => undefined);
    } catch {
      // CDP was never initialised in this tab.
    }
    await signOut();
  }, []);

  return {
    ready: session.ready,
    authenticated: Boolean(session.principal),
    user,
    getAccessToken,
    login,
    logout,
    evmWallets,
    embeddedEvmWallet,
    solanaWallets,
    embeddedSolanaWallet: null,
    provisionSolana,
  };
}
