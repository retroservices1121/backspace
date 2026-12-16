import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { FEATURE_MARKETS } from '@/lib/flags';
import { CopyIcon, WalletIcon } from './icons';
import { SETTINGS_ROUTES } from './routes';
import { chainLabel, shortAddress, type DisplayWallet } from './settings-core';
import { SettingsRow, SettingsScreenFrame, SettingsSection } from './settings-ui';
import { useCopy } from './use-copy';
import { useSettingsWallets } from './use-wallets';

/**
 * Read-only list of the account's wallet addresses: stored wallets (GET /wallets) plus the registered
 * Coinbase CDP embedded wallet (GET /native/markets/account), ordered by GET /users/me/primary-wallet.
 * Nothing here moves funds: there are no swaps, sends or token trades. The web `pages/settings/wallet.tsx`
 * Gate copy and the Trading wallet / Portfolio links only appear when the markets flag is on.
 */
export function WalletSettingsScreen() {
  const wallets = useSettingsWallets();
  const copy = useCopy();

  return <SettingsScreenFrame title="Wallet" refreshing={wallets.isRefetching} onRefresh={() => { void wallets.refetch(); }}>
    <SettingsSection title="Your wallets" description="Addresses linked to your Backspace account. Tap an address to copy it.">
      {wallets.isLoading
        ? <View style={styles.state}><LoadingState label="Loading wallets" /></View>
        : wallets.isError
          ? <View style={styles.state}><EmptyState title="Could not load wallets" message={wallets.error instanceof Error ? wallets.error.message : 'Something went wrong.'} onRetry={() => { void wallets.refetch(); }} /></View>
          : wallets.rows.length === 0
            ? <View style={styles.state}><EmptyState title="No wallets yet" message={FEATURE_MARKETS ? 'Your embedded trading wallet is created the first time you open the trading wallet.' : 'Wallets you create or link on Backspace will show up here.'} /></View>
            : wallets.rows.map((wallet, index) => <WalletRow key={wallet.key} wallet={wallet} first={index === 0} copied={copy.copied === wallet.key} failed={copy.failed === wallet.key} onCopy={() => { void copy.copy(wallet.key, wallet.address, 'Address copied'); }} />)}
    </SettingsSection>

    {FEATURE_MARKETS ? <>
      <SettingsSection title="Prediction market account" description="Backspace Markets is connected exclusively to Gate DexBuilder. Wallet enrollment, deposits, withdrawals and trading will become available here when Gate activates the Backspace Builder account flow.">
        <SettingsRow first label="Trading wallet" detail="Register, deposit and withdraw with Gate" chevron icon={(c) => <WalletIcon color={c} />} onPress={() => router.push(SETTINGS_ROUTES.funding)} />
        <SettingsRow label="Portfolio" detail="Your Gate positions" chevron onPress={() => router.navigate(SETTINGS_ROUTES.portfolio)} />
      </SettingsSection>
      <SettingsSection title="Spot wallet" description="Existing Backspace spot-wallet support remains separate from prediction markets while the Gate account integration is completed." />
    </> : null}
  </SettingsScreenFrame>;
}

function WalletRow({ wallet, first, copied, failed, onCopy }: { wallet: DisplayWallet; first: boolean; copied: boolean; failed: boolean; onCopy: () => void }) {
  const tags = [chainLabel(wallet.chain), wallet.embedded ? 'Embedded' : 'Linked', wallet.primary ? 'Primary' : null].filter(Boolean).join(' · ');
  return <SettingsRow
    first={first}
    label={copied ? 'Copied' : failed ? 'Could not copy' : shortAddress(wallet.address)}
    detail={tags}
    icon={(c) => <CopyIcon color={copied ? colors.green2 : failed ? colors.pink2 : c} />}
    accessibilityHint={`Copies the full address ${wallet.address}`}
    onPress={onCopy}
  />;
}

const styles = StyleSheet.create({
  state: { minHeight: 200 },
});
