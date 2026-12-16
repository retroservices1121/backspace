import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeftIcon, SearchIcon } from '@/components/icons';
import { colors } from '@/constants/theme';

/** Stack screen header: back button, title (+ optional subtitle) and trailing actions. */
export function ProfileTopBar({ title, subtitle, back = true, right }: { title: string; subtitle?: string; back?: boolean; right?: ReactNode }) {
  return <View style={styles.root}>
    {back ? <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={styles.icon}>
      <ArrowLeftIcon color={colors.ink} width={22} height={22} />
    </Pressable> : null}
    <View style={styles.copy}>
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">{title}</Text>
      {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
    </View>
    {right ? <View style={styles.right}>{right}</View> : null}
  </View>;
}

/** Round icon button for top bars. */
export function TopBarButton({ label, onPress, children }: { label: string; onPress: () => void; children: ReactNode }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={6} onPress={onPress} style={({ pressed }) => [styles.icon, pressed && styles.pressed]}>{children}</Pressable>;
}

/** Opens user search. Exported for app top bars (web shows search as a toggle in the top navigation). */
export function SearchButton() {
  return <TopBarButton label="Search people" onPress={() => router.push('/search')}><SearchIcon color={colors.ink2} width={21} height={21} /></TopBarButton>;
}

const styles = StyleSheet.create({
  root: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.canvas },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: colors.surfaceRaised },
  copy: { flex: 1, paddingHorizontal: 4 },
  title: { color: colors.ink, fontSize: 18, fontWeight: '800', letterSpacing: -0.3 },
  subtitle: { color: colors.ink3, fontSize: 12, marginTop: 1 },
  right: { flexDirection: 'row', alignItems: 'center', gap: 2 },
});
