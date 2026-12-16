import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowLeftIcon } from '@/components/icons';
import { chrome, colors } from '@/constants/theme';

/** Sticky "← Title" header for detail routes (web `/post/[uuid]`, `/bookmarks`). */
export function BackHeader({ title, right }: { title: string; right?: ReactNode }) {
  function back() {
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }
  return <View style={styles.root}>
    <Pressable accessibilityRole="button" accessibilityLabel="Back" hitSlop={8} onPress={back} style={styles.back}>
      <ArrowLeftIcon color={colors.ink2} width={22} height={22} />
    </Pressable>
    <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>{title}</Text>
    {right ? <View style={styles.right}>{right}</View> : null}
  </View>;
}

const styles = StyleSheet.create({
  root: { height: 54, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: chrome.header },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: colors.ink, fontSize: 18, fontWeight: '700' },
  right: { marginLeft: 'auto' },
});
