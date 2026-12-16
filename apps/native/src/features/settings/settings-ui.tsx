import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { type AccessibilityRole, type AccessibilityState, ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeftIcon, ChevronRightIcon } from '@/components/icons';
import { colors } from '@/constants/theme';

/** "← Title" header for pushed settings screens. Falls back to the app entry when there is no history. */
export function SettingsHeader({ title }: { title: string }) {
  function back() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }
  return <View style={styles.header}>
    <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} onPress={back} style={({ pressed }) => [styles.back, pressed && styles.pressed]}>
      <ArrowLeftIcon color={colors.ink2} width={22} height={22} />
    </Pressable>
    <Text accessibilityRole="header" numberOfLines={1} style={styles.headerTitle}>{title}</Text>
  </View>;
}

/** Safe-area screen with the back header and a scrolling body. */
export function SettingsScreenFrame({ title, children, refreshing, onRefresh }: { title: string; children: ReactNode; refreshing?: boolean; onRefresh?: () => void }) {
  const insets = useSafeAreaInsets();
  const refreshControl = onRefresh ? <RefreshControl refreshing={Boolean(refreshing)} onRefresh={onRefresh} tintColor={colors.brand2} colors={[colors.brand2]} progressBackgroundColor={colors.surface} /> : undefined;
  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <SettingsHeader title={title} />
    <ScrollView style={styles.scroll} refreshControl={refreshControl} contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 32 }]}>
      {children}
    </ScrollView>
  </View>;
}

export function SettingsSection({ title, description, children }: { title?: string; description?: string; children?: ReactNode }) {
  return <View style={styles.section}>
    {title ? <Text accessibilityRole="header" style={styles.sectionTitle}>{title}</Text> : null}
    {description ? <Text style={styles.sectionDescription}>{description}</Text> : null}
    {children ? <View style={styles.card}>{children}</View> : null}
  </View>;
}

type RowProps = {
  label: string;
  /** Secondary text under the label. */
  detail?: string;
  /** Right-aligned value (read-only rows). */
  value?: string;
  icon?: (color: string) => ReactNode;
  onPress?: () => void;
  accessibilityHint?: string;
  destructive?: boolean;
  busy?: boolean;
  /** Draws no divider above the row (first row of a card). */
  first?: boolean;
  /** Rows that open another screen show a chevron; actions (links, sign out) do not. */
  chevron?: boolean;
  /** Right-hand accessory (e.g. a check mark on a selected option). */
  trailing?: (color: string) => ReactNode;
  /** Defaults to "button" for chevron rows and "link" for actions. */
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
};

export function SettingsRow({ label, detail, value, icon, onPress, accessibilityHint, destructive, busy, first, chevron, trailing, accessibilityRole, accessibilityState }: RowProps) {
  const tint = destructive ? colors.pink2 : colors.ink2;
  const content = <>
    {icon ? <View style={styles.rowIcon}>{busy ? <ActivityIndicator color={tint} /> : icon(tint)}</View> : null}
    <View style={styles.rowText}>
      <Text style={[styles.rowLabel, destructive && styles.destructive]} numberOfLines={1}>{label}</Text>
      {detail ? <Text style={styles.rowDetail}>{detail}</Text> : null}
    </View>
    {value ? <Text style={styles.rowValue} numberOfLines={1} selectable>{value}</Text> : null}
    {!icon && busy ? <ActivityIndicator color={tint} /> : null}
    {trailing ? trailing(colors.brand2) : null}
    {chevron ? <ChevronRightIcon color={colors.ink3} width={18} height={18} /> : null}
  </>;
  const rowStyle = [styles.row, !first && styles.divider];
  if (!onPress) return <View style={rowStyle} accessible accessibilityLabel={value ? `${label}, ${value}` : detail ? `${label}. ${detail}` : label}>{content}</View>;
  return <Pressable
    accessibilityRole={accessibilityRole ?? (chevron ? 'button' : 'link')}
    accessibilityLabel={label}
    accessibilityHint={accessibilityHint}
    accessibilityState={{ disabled: Boolean(busy), busy: Boolean(busy), ...accessibilityState }}
    disabled={busy}
    onPress={onPress}
    style={({ pressed }) => [...rowStyle, pressed && styles.pressed]}
  >{content}</Pressable>;
}

export function SettingsNote({ children }: { children: ReactNode }) {
  return <Text style={styles.note}>{children}</Text>;
}

export const settingsStyles = StyleSheet.create({
  inlineError: { color: colors.pink2, fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
});

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  scroll: { flex: 1 },
  body: { padding: 16, gap: 22 },
  header: { height: 54, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.canvas },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { flex: 1, color: colors.ink, fontSize: 18, fontWeight: '700' },
  section: { gap: 8 },
  sectionTitle: { color: colors.ink3, fontSize: 12, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', paddingHorizontal: 4 },
  sectionDescription: { color: colors.ink3, fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 16, overflow: 'hidden' },
  row: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  pressed: { backgroundColor: colors.surfaceRaised },
  rowIcon: { width: 24, alignItems: 'center' },
  rowText: { flex: 1, minWidth: 0 },
  rowLabel: { color: colors.ink, fontSize: 15, fontWeight: '600' },
  rowDetail: { color: colors.ink3, fontSize: 12, lineHeight: 17, marginTop: 3 },
  rowValue: { maxWidth: '55%', color: colors.ink3, fontSize: 14 },
  destructive: { color: colors.pink2 },
  note: { color: colors.ink3, fontSize: 13, lineHeight: 19, paddingHorizontal: 4 },
});
