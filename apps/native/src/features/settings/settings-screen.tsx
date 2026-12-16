import * as Application from 'expo-application';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Text } from 'react-native';
import { useSession } from '@/auth/session';
import { appearanceMode } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { BellIcon, DocumentIcon, IdCardIcon, LogoutIcon, MoonIcon, PencilIcon, ShieldIcon, SunIcon, WalletIcon } from './icons';
import { openWebPage } from './links';
import { SETTINGS_ROUTES } from './routes';
import { PRIVACY_URL, TERMS_URL, versionLabel } from './settings-core';
import { SettingsNote, SettingsRow, SettingsScreenFrame, SettingsSection, settingsStyles } from './settings-ui';
import { useSignOut } from './use-sign-out';

const APP_VERSION = versionLabel(Application.nativeApplicationVersion ?? Constants.expoConfig?.version, Application.nativeBuildVersion);

/**
 * Settings list (web `pages/settings/index.tsx` mobile list): Account (Edit profile, Account details),
 * Appearance, Notifications (web's "coming soon" page), Security, Wallet. Billing and Creator (Stripe) are
 * not offered in the app.
 */
export function SettingsScreen() {
  const session = useSession();
  const me = useMe();
  const user = me.data ?? null;
  const { signingOut, error, confirmSignOut } = useSignOut();

  return <SettingsScreenFrame title="Settings" refreshing={me.isRefetching} onRefresh={() => { void me.refetch(); }}>
    <SettingsSection title="Account">
      <SettingsRow first label="Display name" value={user?.name || '—'} />
      <SettingsRow label="Username" value={user ? `@${user.username}` : '—'} />
      <SettingsRow label="Email" value={session.user?.email ?? 'Not linked'} />
      <SettingsRow label="Edit profile" detail="Photo, banner, name and bio" chevron icon={(c) => <PencilIcon color={c} />} onPress={() => router.push(SETTINGS_ROUTES.editProfile)} />
      <SettingsRow label="Account details" detail="Username, first and last name, date of birth" chevron icon={(c) => <IdCardIcon color={c} />} onPress={() => router.push(SETTINGS_ROUTES.account)} />
    </SettingsSection>
    {me.isError && user ? <Text accessibilityRole="alert" style={settingsStyles.inlineError}>Could not refresh your account. Pull down to try again.</Text> : null}

    <SettingsSection title="Preferences">
      <SettingsRow first label="Appearance" value={appearanceMode === 'light' ? 'Light' : 'Dark'} chevron icon={(c) => (appearanceMode === 'light' ? <SunIcon color={c} /> : <MoonIcon color={c} />)} onPress={() => router.push(SETTINGS_ROUTES.appearance)} />
      <SettingsRow label="Notifications" detail="Coming soon" chevron icon={(c) => <BellIcon color={c} />} onPress={() => router.push(SETTINGS_ROUTES.notifications)} />
    </SettingsSection>

    <SettingsSection title="Security and wallet">
      <SettingsRow first label="Security" detail="Sign-in and account removal" chevron icon={(c) => <ShieldIcon color={c} />} onPress={() => router.push(SETTINGS_ROUTES.security)} />
      <SettingsRow label="Wallet" detail="Your wallet addresses" chevron icon={(c) => <WalletIcon color={c} />} onPress={() => router.push(SETTINGS_ROUTES.wallet)} />
    </SettingsSection>

    <SettingsSection title="Billing">
      <SettingsRow first label="Subscriptions and payouts" detail="Billing and creator payouts are not available in the app." />
    </SettingsSection>

    <SettingsSection title="Legal">
      <SettingsRow first label="Terms and Conditions" icon={(c) => <DocumentIcon color={c} />} accessibilityHint="Opens in the in-app browser" onPress={() => { void openWebPage(TERMS_URL); }} />
      <SettingsRow label="Privacy Policy" icon={(c) => <DocumentIcon color={c} />} accessibilityHint="Opens in the in-app browser" onPress={() => { void openWebPage(PRIVACY_URL); }} />
    </SettingsSection>

    <SettingsSection>
      <SettingsRow first label="Sign out" destructive busy={signingOut} icon={(c) => <LogoutIcon color={c} />} onPress={confirmSignOut} />
    </SettingsSection>
    {error ? <Text accessibilityRole="alert" style={settingsStyles.inlineError}>{error}</Text> : null}

    <SettingsNote>Backspace {APP_VERSION}</SettingsNote>
  </SettingsScreenFrame>;
}
