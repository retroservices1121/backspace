import { router } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { useMemo } from 'react';
import { StyleSheet, Text, type TextStyle } from 'react-native';
import { colors } from '@/constants/theme';
import { isSafeLink, parseRichText, type RichBlock, type RichSegment } from './rich-text-core';

function openLink(url: string) {
  if (isSafeLink(url)) openBrowserAsync(url).catch(() => undefined);
}

function Segment({ segment }: { segment: RichSegment }) {
  switch (segment.kind) {
    case 'mention':
      return <Text accessibilityRole="link" onPress={() => router.push(`/u/${encodeURIComponent(segment.username)}`)} style={styles.mention}>@{segment.username}</Text>;
    case 'link':
      return <Text accessibilityRole="link" onPress={() => openLink(segment.url)} style={styles.link}>{segment.label}</Text>;
    case 'hashtag':
      return <Text style={styles.hashtag}>#{segment.tag}</Text>;
    default:
      return <Text style={[segment.bold && styles.bold, segment.italic && styles.italic, segment.code && styles.code]}>{segment.text}</Text>;
  }
}

function prefix(block: RichBlock) {
  if (block.variant === 'item') return '•  ';
  if (block.variant === 'quote') return '│ ';
  return '';
}

/**
 * Renders post/comment text (Slate JSON or plain) like web RichRender + SmartContent: @mentions open the
 * profile, http(s) links open in the in-app browser, hashtags are highlighted only.
 */
export function RichText({ value, numberOfLines, style }: { value: string | null | undefined; numberOfLines?: number; style?: TextStyle }) {
  const blocks = useMemo(() => parseRichText(value), [value]);
  if (blocks.length === 0) return null;
  return <Text numberOfLines={numberOfLines} style={[styles.base, style]}>
    {blocks.map((block, index) => <Text key={index} style={block.variant === 'quote' ? styles.quote : block.variant === 'code' ? styles.code : undefined}>
      {index > 0 ? '\n' : ''}{prefix(block)}
      {block.segments.map((segment, i) => <Segment key={i} segment={segment} />)}
    </Text>)}
  </Text>;
}

const styles = StyleSheet.create({
  base: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  mention: { color: colors.brand2, fontWeight: '600' },
  link: { color: colors.brand2, textDecorationLine: 'underline' },
  hashtag: { color: colors.brand2 },
  bold: { fontWeight: '700' },
  italic: { fontStyle: 'italic' },
  code: { fontFamily: 'Menlo', fontSize: 13, color: colors.ink2 },
  quote: { color: colors.ink2 },
});
