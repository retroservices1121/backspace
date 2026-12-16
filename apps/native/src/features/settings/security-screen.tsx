import { Text } from 'react-native';
import { useSession } from '@/auth/session';
import { useMe } from '@/hooks/use-me';
import { CopyIcon, LogoutIcon, MailIcon } from './icons';
import { openMail } from './links';
import { accountDeletionMailto, SUPPORT_EMAIL } from './settings-core';
import { SettingsRow, SettingsScreenFrame, SettingsSection, settingsStyles } from './settings-ui';
import { useCopy } from './use-copy';
import { useSignOut } from './use-sign-out';

/**
 * Web `pages/settings/security.tsx`: passwordless sign-in copy and the support-email account removal path.
 * There is no server endpoint to sign out of every device or to delete an account in-app yet.
 */
export function SecuritySettingsScreen() {
  const session = useSession();
  const me = useMe();
  const accountId = me.data?.id ?? me.data?.uuid ?? null;
  const { signingOut, error, confirmSignOut } = useSignOut();
  const copy = useCopy();

  return <SettingsScreenFrame title="Security">
    <SettingsSection
      title="Sign-in and credentials"
      description="Backspace has no password. Sign in with a one-time code sent to your email, or with Apple or Google using the same verified email. To change your sign-in email, contact support."
    >
      <SettingsRow first label="Signed in as" value={session.user?.email ?? 'Apple or Google account'} />
      <SettingsRow label="Sign out of this device" destructive busy={signingOut} icon={(c) => <LogoutIcon color={c} />} onPress={confirmSignOut} />
    </SettingsSection>
    {error ? <Text accessibilityRole="alert" style={settingsStyles.inlineError}>{error}</Text> : null}

    <SettingsSection title="Account removal" description="Disabling or deleting your account is handled by support. Email us from the address you sign in with and include your account id.">
      <SettingsRow
        first
        label="Email support to delete your account"
        detail={SUPPORT_EMAIL}
        icon={(c) => <MailIcon color={c} />}
        accessibilityHint="Opens your email app with a prepared message"
        onPress={() => { void openMail(accountDeletionMailto(accountId), SUPPORT_EMAIL); }}
      />
      {accountId ? <SettingsRow
        label={copy.copied === 'account-id' ? 'Account id copied' : copy.failed === 'account-id' ? 'Could not copy account id' : 'Copy account id'}
        detail={accountId}
        icon={(c) => <CopyIcon color={c} />}
        accessibilityHint="Copies your account id to paste into the email"
        onPress={() => { void copy.copy('account-id', accountId, 'Account id copied'); }}
      /> : null}
    </SettingsSection>
  </SettingsScreenFrame>;
}
