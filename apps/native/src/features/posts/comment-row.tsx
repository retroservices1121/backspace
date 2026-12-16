import type { Comment } from '@backspace/api-client';
import { router } from 'expo-router';
import { memo } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar } from '@/components/avatar';
import { HeartIcon } from '@/components/icons';
import { colors } from '@/constants/theme';
import { compactCount, relativeTime } from '@/lib/format-core';
import { RichText } from './rich-text';

type Props = {
  comment: Comment;
  isAuthor: boolean;
  onToggleLike: (comment: Comment) => void;
  onDelete: (comment: Comment) => Promise<void>;
};

/** One reply in a thread (web `Comment/Comment.tsx`). Long-press your own reply to delete it. */
export const CommentRow = memo(function CommentRow({ comment, isAuthor, onToggleLike, onDelete }: Props) {
  const { author } = comment;
  const name = author.name || author.username;
  const liked = comment.likes.length > 0;
  const openProfile = () => router.push(`/u/${encodeURIComponent(author.username)}`);

  function confirmDelete() {
    Alert.alert('Delete reply?', 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { onDelete(comment).catch((error: unknown) => Alert.alert('Could not delete reply', error instanceof Error ? error.message : 'Try again.')); } },
    ]);
  }

  return <Pressable
    accessibilityHint={isAuthor ? 'Long press to delete your reply' : undefined}
    accessibilityActions={isAuthor ? [{ name: 'delete', label: 'Delete reply' }] : undefined}
    onAccessibilityAction={(event) => { if (event.nativeEvent.actionName === 'delete') confirmDelete(); }}
    onLongPress={isAuthor ? confirmDelete : undefined}
    style={styles.root}
  >
    <Pressable accessibilityRole="button" accessibilityLabel={`${name} profile`} onPress={openProfile}>
      <Avatar media={author.avatar} size={34} ring={false} />
    </Pressable>
    <View style={styles.body}>
      <View style={styles.head}>
        <Text numberOfLines={1} style={styles.name} onPress={openProfile}>{name}</Text>
        <Text numberOfLines={1} style={styles.handle}>@{author.username}</Text>
        <Text style={styles.time}>· {relativeTime(comment.createdAt)}{comment.edited ? ' · edited' : ''}</Text>
      </View>
      <RichText value={comment.text} style={styles.text} />
      <Pressable accessibilityRole="button" accessibilityLabel={liked ? 'Unlike reply' : 'Like reply'} accessibilityState={{ selected: liked }} hitSlop={8} onPress={() => onToggleLike(comment)} style={styles.like}>
        <HeartIcon filled={liked} color={liked ? colors.pink : colors.ink3} width={16} height={16} />
        <Text style={[styles.count, liked && styles.liked]}>{compactCount(comment._count.likes)}</Text>
      </Pressable>
    </View>
  </Pressable>;
});

const styles = StyleSheet.create({
  root: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  body: { flex: 1, minWidth: 0 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  name: { color: colors.ink, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  handle: { color: colors.ink3, fontSize: 13, flexShrink: 2 },
  time: { color: colors.ink3, fontSize: 12 },
  text: { fontSize: 14, lineHeight: 20, marginTop: 2 },
  like: { marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', minHeight: 28 },
  count: { color: colors.ink3, fontSize: 12 },
  liked: { color: colors.pink },
});
