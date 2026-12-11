import { CDPHooksProvider } from '@coinbase/cdp-hooks';
import {
  authenticateWithJWT, sendEvmTransaction, signEvmMessage, signEvmTypedData,
} from '@coinbase/cdp-core';
import type { GateWalletSigner } from '@backspace/markets';
import { type ComponentProps, type ComponentType, type ReactNode } from 'react';
import { FEATURE_MARKETS } from '@/lib/flags';
import { getCdpToken } from './api';

// The SDK declares React 18 children types. This provider passes its children through on React 19.
const NativeCDPProvider = CDPHooksProvider as unknown as ComponentType<{
  config: ComponentProps<typeof CDPHooksProvider>['config'];
  children: ReactNode;
}>;

export const gateCdpProjectId = process.env.EXPO_PUBLIC_CDP_PROJECT_ID;

// The JWT comes from the server with the current Backspace session (via the shared API client), so the
// config never changes and needs no session dependency.
const cdpConfig = {
  projectId: gateCdpProjectId ?? '',
  ethereum: { createOnLogin: 'eoa' as const },
  customAuth: { getJwt: getCdpToken },
};

/** Coinbase CDP embedded wallet for Gate funding. Only mounted when markets are enabled and CDP is configured. */
export function GateWalletProvider({ children }: { children: ReactNode }) {
  return FEATURE_MARKETS && gateCdpProjectId ? <NativeCDPProvider config={cdpConfig}>{children}</NativeCDPProvider> : <>{children}</>;
}

export async function openNativeGateWallet(): Promise<GateWalletSigner> {
  if (!gateCdpProjectId) throw new Error('Trading wallet sign-in is unavailable.');
  const { user } = await authenticateWithJWT();
  const evmAccount = user.evmAccountObjects?.[0]?.address as `0x${string}` | undefined;
  if (!evmAccount) throw new Error('Your embedded EVM wallet is unavailable.');
  return {
    address: evmAccount,
    signMessage: async (message) => (await signEvmMessage({ evmAccount, message })).signature,
    signTypedData: async (typedData) => (await signEvmTypedData({
      evmAccount, typedData: typedData as Parameters<typeof signEvmTypedData>[0]['typedData'],
    })).signature,
    sendTransaction: async (deposit, transaction, idempotencyKey) => (await sendEvmTransaction({
      evmAccount, network: deposit.cdpNetwork, idempotencyKey,
      transaction: { type: 'eip1559', chainId: transaction.chainId, to: transaction.to as `0x${string}`,
        data: transaction.data as `0x${string}`, value: BigInt(transaction.value) },
    })).transactionHash,
  };
}
