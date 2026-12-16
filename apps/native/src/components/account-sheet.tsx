import { type Href, router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthGate } from '@/auth/auth-gate';
import { Avatar } from '@/components/avatar';
import { BagIcon, BookmarkIcon, CommunitiesIcon, HomeIcon, LogoutIcon, MarketsIcon, MessagesIcon, SettingsIcon, UserIcon } from '@/components/icons';
import { colors } from '@/constants/theme';
import { WalletIcon } from '@/features/settings/icons';
import { useViewer } from '@/hooks/use-viewer';
import { FEATURE_MARKETS } from '@/lib/flags';
import { compactCount } from '@/lib/format-core';

type Item = { label: string; href: Href; icon: (color: string) => ReactNode };

const ITEMS: Item[] = [
  { label: 'Profile', href: '/(tabs)/profile', icon: (c) => <UserIcon color={c} width={21} height={21} /> },
  { label: 'Home', href: '/(tabs)/home', icon: (c) => <HomeIcon color={c} width={21} height={21} /> },
  ...(FEATURE_MARKETS ? [
    { label: 'Markets', href: '/(tabs)/markets', icon: (c: string) => <MarketsIcon color={c} width={21} height={21} /> },
    { label: 'Portfolio', href: '/(tabs)/portfolio', icon: (c: string) => <BagIcon color={c} width={21} height={21} /> },
  ] satisfies Item[] : []),
  { label: 'Communities', href: '/(tabs)/communities', icon: (c) => <CommunitiesIcon color={c} width={21} height={21} /> },
  { label: 'Messages', href: '/(tabs)/messages', icon: (c) => <MessagesIcon color={c} width={21} height={21} /> },
  { label: 'Wallet', href: '/settings/wallet', icon: (c) => <WalletIcon color={c} width={21} height={21} /> },
  { label: 'Bookmarks', href: '/bookmarks', icon: (c) => <BookmarkIcon color={c} width={21} height={21} /> },
  { label: 'Settings', href: '/settings', icon: (c) => <SettingsIcon color={c} width={21} height={21} /> },
];

/** Account drawer as a bottom sheet (web `NavigationV2/AccountDrawer.tsx`). */
export function AccountSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const viewer = useViewer();
  const gate = useAuthGate();
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function go(href: Href) {
    onClose();
    router.navigate(href);
  }

  async function signOut() {
    setSigningOut(true); setError(null);
    try {
      await gate.signOut();
      onClose();
      router.replace('/sign-in');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign out.');
    } finally { setSigningOut(false); }
  }

  return <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
    <Pressable accessibilityRole="button" accessibilityLabel="Close account menu" onPress={onClose} style={styles.backdrop} />
    <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]} accessibilityViewIsModal>
      <View style={styles.grabber} />
      <View style={styles.header}>
        <Avatar media={viewer?.avatar} size={52} />
        <View style={styles.headerText}>
          <Text numberOfLines={1} style={styles.name}>{viewer?.name || viewer?.username || 'Backspace member'}</Text>
          {viewer ? <Text numberOfLines={1} style={styles.handle}>@{viewer.username}</Text> : null}
          {viewer ? <Text style={styles.counts}><Text style={styles.countValue}>{compactCount(viewer.followingCount)}</Text> Following   <Text style={styles.countValue}>{compactCount(viewer.followerCount)}</Text> Followers</Text> : null}
        </View>
      </View>
      <ScrollView bounces={false}>
        {ITEMS.map((item) => <Pressable key={item.label} accessibilityRole="button" onPress={() => go(item.href)} style={({ pressed }) => [styles.item, pressed && styles.pressed]}>
          {item.icon(colors.ink2)}<Text style={styles.itemText}>{item.label}</Text>
        </Pressable>)}
        <Pressable accessibilityRole="button" disabled={signingOut} onPress={signOut} style={({ pressed }) => [styles.item, styles.signOut, pressed && styles.pressed]}>
          {signingOut ? <ActivityIndicator color={colors.pink2} /> : <LogoutIcon color={colors.pink2} width={21} height={21} />}<Text style={[styles.itemText, styles.signOutText]}>Sign out</Text>
        </Pressable>
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
      </ScrollView>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.55)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, maxHeight: '85%', backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12 },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.lineStrong, marginTop: 8, marginBottom: 10 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, marginBottom: 6 },
  headerText: { flex: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 17, fontWeight: '800' },
  handle: { color: colors.ink3, fontSize: 13, marginTop: 2 },
  counts: { color: colors.ink3, fontSize: 12, marginTop: 6 },
  countValue: { color: colors.ink, fontWeight: '700' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 50, paddingHorizontal: 10, borderRadius: 12 },
  pressed: { backgroundColor: colors.surfaceRaised },
  itemText: { color: colors.ink, fontSize: 16, fontWeight: '600' },
  signOut: { marginTop: 4 },
  signOutText: { color: colors.pink2 },
  error: { color: colors.pink2, fontSize: 13, paddingHorizontal: 10, marginTop: 4 },
});
