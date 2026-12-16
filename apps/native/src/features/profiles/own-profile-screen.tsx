import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, type AlertButton, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthGate } from '@/auth/auth-gate';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { useTabBarHeight } from '@/hooks/use-tab-bar-height';
import { GearIcon } from './icons';
import { ProfileScreen } from './profile-screen';
import { SearchButton, TopBarButton } from './profile-top-bar';

/** The Profile tab: the signed-in user's own profile, plus search and the account menu (edit, sign out). */
export function OwnProfileScreen() {
  const insets = useSafeAreaInsets();
  const { height: tabBarHeight } = useTabBarHeight();
  const me = useMe();
  const gate = useAuthGate();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await gate.signOut();
      router.replace('/sign-in');
    } catch (error) {
      Alert.alert('Could not sign out', error instanceof Error ? error.message : 'Try again.');
    } finally {
      setSigningOut(false);
    }
  }

  function confirmSignOut() {
    Alert.alert('Sign out?', 'You will need to sign in again to use Backspace.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: () => void signOut() },
    ]);
  }

  /**
   * Android alerts show at most three buttons, so iOS gets an explicit Cancel while Android relies on
   * `cancelable` (back button or tapping outside dismisses it).
   */
  function openMenu() {
    const actions: AlertButton[] = [
      { text: 'Edit profile', onPress: () => router.push('/settings/profile') },
      { text: 'Settings', onPress: () => router.push('/settings') },
      { text: 'Sign out', style: 'destructive', onPress: confirmSignOut },
    ];
    Alert.alert('Account', undefined, Platform.OS === 'ios' ? [...actions, { text: 'Cancel', style: 'cancel' }] : actions, { cancelable: true });
  }

  const actions = <>
    <SearchButton />
    {signingOut
      ? <View style={styles.busy}><ActivityIndicator color={colors.ink2} /></View>
      : <TopBarButton label="Account and settings" onPress={openMenu}><GearIcon color={colors.ink2} width={21} height={21} /></TopBarButton>}
  </>;

  const username = me.data?.username;
  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    {username
      ? <ProfileScreen username={username} isSelf back={false} bottomInset={tabBarHeight} topBarRight={actions} />
      : me.isPending
        ? <LoadingState label="Loading your profile" />
        : <EmptyState title="Could not load your profile" message={me.error?.message || 'Something went wrong.'} onRetry={() => me.refetch()} />}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  busy: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
});
