import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { FEATURE_MARKETS } from '@/lib/flags';
import { SETTINGS_ROUTES } from './routes';
import { SettingsRow } from './settings-ui';
import { useSignOut } from './use-sign-out';

const destinations: [string, Href][] = [
  ['Profile', '/(tabs)/profile'],
  ['Communities', '/(tabs)/communities'],
  ['Messages', '/(tabs)/messages'],
  ['Bookmarks', '/bookmarks'],
  ['Settings', SETTINGS_ROUTES.index],
  ['Wallet', SETTINGS_ROUTES.wallet],
];
if (FEATURE_MARKETS) destinations.push(['Markets', '/(tabs)/markets'], ['Portfolio', SETTINGS_ROUTES.portfolio]);

export function AccountMenu() {
  const [open, setOpen] = useState(false);
  const { data: user } = useMe();
  const { signingOut, confirmSignOut, error } = useSignOut();
  const { bottom } = useSafeAreaInsets();
  const close = () => setOpen(false);

  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="Open account menu" hitSlop={6} onPress={() => setOpen(true)} style={styles.avatar}>
      <Text style={styles.name}>{(user?.name || user?.username || 'B').slice(0, 1).toUpperCase()}</Text>
    </Pressable>
    <Modal visible={open} transparent animationType="slide" onRequestClose={close}>
      <View style={styles.container}>
        <Pressable accessibilityRole="button" accessibilityLabel="Close account menu" style={StyleSheet.absoluteFill} onPress={close} />
        <ScrollView accessibilityViewIsModal style={styles.sheet} contentContainerStyle={{ paddingBottom: bottom + 12 }}>
          <Text accessibilityRole="header" style={[styles.name, styles.heading]}>{user ? '@' + user.username : 'Account'}</Text>
          {destinations.map(([label, href]) => <SettingsRow key={label} label={label} chevron onPress={() => {
            close();
            router.navigate(href);
          }} />)}
          <SettingsRow label="Sign out" accessibilityRole="button" destructive busy={signingOut} onPress={confirmSignOut} />
          {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
          <SettingsRow label="Cancel" accessibilityRole="button" onPress={close} />
        </ScrollView>
      </View>
    </Modal>
  </>;
}

const styles = StyleSheet.create({
  avatar: { marginLeft: 'auto', width: 34, height: 34, borderRadius: 17, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  name: { fontWeight: '800', fontSize: 17, color: colors.ink },
  heading: { padding: 16 },
  container: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { flexGrow: 0, maxHeight: '85%', backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  error: { color: colors.pink2, padding: 16 },
});
