import { getPrimaryWalletAddress, getWallets, isApiError } from '@backspace/api-client';
import type { GateTradingAccount } from '@backspace/markets';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { apiClient } from '@/lib/api/client';
import { nativeGateApi } from '@/features/markets/api';
import { displayWallets, type DisplayWallet } from './settings-core';
import { settingsQueryKeys } from './query-keys';

const retry = (count: number, error: unknown) => !(isApiError(error) && error.status > 0 && error.status < 500) && count < 2;

/**
 * Read-only wallet list for settings: GET /wallets (stored Wallet rows), GET /native/markets/account (the
 * registered Coinbase CDP embedded trading wallet, stored in GateAccount, not Wallet) and
 * GET /users/me/primary-wallet (ordering only). The trading-account and primary lookups are best-effort:
 * their failure does not fail the screen.
 */
export function useSettingsWallets() {
  const wallets = useQuery({ queryKey: settingsQueryKeys.wallets, queryFn: () => getWallets(apiClient), staleTime: 60_000, retry });
  const trading = useQuery({ queryKey: settingsQueryKeys.tradingAccount, queryFn: () => nativeGateApi<GateTradingAccount>('/account'), staleTime: 60_000, retry });
  const primary = useQuery({ queryKey: settingsQueryKeys.primaryWallet, queryFn: () => getPrimaryWalletAddress(apiClient), staleTime: 60_000, retry });
  const tradingAddress = trading.data?.registered ? trading.data.address : null;
  const rows = useMemo<DisplayWallet[]>(
    () => displayWallets(wallets.data ?? [], primary.data, tradingAddress),
    [wallets.data, primary.data, tradingAddress],
  );
  return {
    rows,
    isLoading: wallets.isPending || trading.isPending,
    // An error only when nothing can be shown and a lookup that could have supplied an address failed,
    // so a failed trading-account lookup is not reported as "No wallets yet".
    isError: rows.length === 0 && (wallets.isError || trading.isError),
    error: wallets.error ?? trading.error,
    isRefetching: wallets.isRefetching || trading.isRefetching || primary.isRefetching,
    refetch: () => Promise.all([wallets.refetch(), trading.refetch(), primary.refetch()]),
  };
}
