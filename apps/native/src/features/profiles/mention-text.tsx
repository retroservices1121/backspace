import { router } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, Text, type TextStyle } from 'react-native';
import { colors } from '@/constants/theme';
import { profileHref, richTextSegments } from './profile-core';

/** Post / bio text (plain or web Slate rich text) with tappable `@username` mentions that open the profile. */
export function MentionText({ text, style, numberOfLines }: { text: string; style?: TextStyle; numberOfLines?: number }) {
  const segments = useMemo(() => richTextSegments(text), [text]);
  return <Text style={style} numberOfLines={numberOfLines}>
    {segments.map((segment, index) => segment.kind === 'mention'
      ? <Text key={index} style={styles.mention} accessibilityRole="link" accessibilityLabel={`Open ${segment.text}'s profile`} onPress={() => router.push(profileHref(segment.username))}>{segment.text}</Text>
      : <Text key={index}>{segment.text}</Text>)}
  </Text>;
}

const styles = StyleSheet.create({ mention: { color: colors.brand2, fontWeight: '600' } });
