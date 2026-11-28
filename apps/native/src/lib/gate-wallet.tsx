import { CDPHooksProvider } from '@coinbase/cdp-hooks';
import {
  authenticateWithJWT, sendEvmTransaction, signEvmMessage, signEvmTypedData,
} from '@coinbase/cdp-core';
import type { GateApi, GateWalletSigner } from '@backspace/markets';
import { type ComponentProps, type ComponentType, type ReactNode, useEffect, useMemo, useRef } from 'react';
import { useSession } from '@/auth/session';
import { authorizedJson } from '@/lib/backspace-api';

// The SDK declares React 18 children types. This provider passes its children through on React 19.
const NativeCDPProvider = CDPHooksProvider as unknown as ComponentType<{
  config: ComponentProps<typeof CDPHooksProvider>['config'];
  children: ReactNode;
}>;

export const gateCdpProjectId = process.env.EXPO_PUBLIC_CDP_PROJECT_ID;

export function GateWalletProvider({ children }: { children: ReactNode }) {
  const { getAccessToken } = useSession();
  const accessToken = useRef(getAccessToken);
  useEffect(() => { accessToken.current = getAccessToken; }, [getAccessToken]);
  const config = useMemo(() => ({
    projectId: gateCdpProjectId ?? '',
    ethereum: { createOnLogin: 'eoa' as const },
    customAuth: {
      getJwt: async () => (await authorizedJson<{ token: string }>('/native/markets/cdp/token', () => accessToken.current())).token,
    },
  }), []);
  return gateCdpProjectId ? <NativeCDPProvider config={config}>{children}</NativeCDPProvider> : <>{children}</>;
}

export function nativeGateApi(getAccessToken: () => Promise<string | null>): GateApi {
  return (path, body, idempotencyKey) => authorizedJson(`/native/markets${path}`, getAccessToken, {
    method: body === undefined ? 'GET' : 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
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
