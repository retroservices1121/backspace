import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackHeader } from '@/components/back-header';
import { UserIcon } from '@/components/icons';
import { TabEmptyState } from '@/components/tab-empty-state';
import { colors } from '@/constants/theme';
import { useViewer } from '@/hooks/use-viewer';

/** Profile stub reached from @mentions and post authors. Full profiles arrive in a later phase. */
export default function UserProfileScreen() {
  const insets = useSafeAreaInsets();
  const viewer = useViewer();
  const { username: raw } = useLocalSearchParams<{ username: string }>();
  const username = typeof raw === 'string' ? raw : '';
  const isMe = Boolean(viewer && viewer.username.toLowerCase() === username.toLowerCase());

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <BackHeader title={username ? `@${username}` : 'Profile'} />
    <TabEmptyState icon={<UserIcon color={colors.brand2} />} title={username ? `@${username}` : 'Profile'} subtitle="Profiles are coming to the app soon." />
    {isMe ? <View style={[styles.footer, { paddingBottom: insets.bottom + 24 }]}>
      <Pressable accessibilityRole="button" onPress={() => router.navigate('/(tabs)/profile')} style={styles.button}><Text style={styles.buttonText}>Go to your profile</Text></Pressable>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  footer: { alignItems: 'center' },
  button: { minHeight: 46, borderRadius: 14, backgroundColor: colors.brand, paddingHorizontal: 22, alignItems: 'center', justifyContent: 'center' },
  buttonText: { color: colors.ink, fontWeight: '800' },
});
