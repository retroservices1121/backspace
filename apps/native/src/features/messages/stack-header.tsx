import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeftIcon } from '@/components/icons';
import { colors } from '@/constants/theme';

/** Header for pushed messages screens: back, optional leading slot, title + subtitle, optional right slot. */
export function MessagesStackHeader({ title, subtitle, leading, right, backLabel = 'Back to messages' }: { title: string; subtitle?: string; leading?: ReactNode; right?: ReactNode; backLabel?: string }) {
  return <View style={styles.root}>
    <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/messages'))} hitSlop={10} style={styles.back} accessibilityRole="button" accessibilityLabel={backLabel}>
      <ArrowLeftIcon color={colors.ink} />
    </Pressable>
    {leading}
    <View style={styles.titles}>
      <Text style={styles.title} numberOfLines={1} accessibilityRole="header">{title}</Text>
      {subtitle ? <Text style={styles.subtitle} numberOfLines={1}>{subtitle}</Text> : null}
    </View>
    {right}
  </View>;
}

const styles = StyleSheet.create({
  root: { height: 56, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  titles: { flex: 1, minWidth: 0 },
  title: { color: colors.ink, fontSize: 17, fontWeight: '800', letterSpacing: -0.3 },
  subtitle: { color: colors.ink3, fontSize: 12, marginTop: 1 },
});
