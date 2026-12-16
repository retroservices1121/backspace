import { getPrimaryWalletAddress, getWallets, isApiError } from '@backspace/api-client';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { apiClient } from '@/lib/api/client';
import { displayWallets, type DisplayWallet } from './settings-core';
import { settingsQueryKeys } from './query-keys';

const retry = (count: number, error: unknown) => !(isApiError(error) && error.status > 0 && error.status < 500) && count < 2;

/**
 * Read-only wallet list for settings: GET /wallets plus GET /users/me/primary-wallet. The primary
 * address only affects ordering/labels, so its failure does not fail the screen.
 */
export function useSettingsWallets() {
  const wallets = useQuery({ queryKey: settingsQueryKeys.wallets, queryFn: () => getWallets(apiClient), staleTime: 60_000, retry });
  const primary = useQuery({ queryKey: settingsQueryKeys.primaryWallet, queryFn: () => getPrimaryWalletAddress(apiClient), staleTime: 60_000, retry });
  const rows = useMemo<DisplayWallet[]>(() => displayWallets(wallets.data ?? [], primary.data), [wallets.data, primary.data]);
  return {
    rows,
    isLoading: wallets.isPending,
    isError: wallets.isError && !wallets.data,
    error: wallets.error,
    isRefetching: wallets.isRefetching || primary.isRefetching,
    refetch: () => Promise.all([wallets.refetch(), primary.refetch()]),
  };
}
