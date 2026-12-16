import type { Comment } from '@backspace/api-client';
import { router } from 'expo-router';
import { memo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Avatar } from '@/components/avatar';
import { HeartIcon } from '@/components/icons';
import { colors } from '@/constants/theme';
import { compactCount, relativeTime } from '@/lib/format-core';
import { POST_MAX_LENGTH } from './post-targets-core';
import { RichText } from './rich-text';
import { postTextDraft, postTextEdit } from './rich-text-core';

type Props = {
  comment: Comment;
  isAuthor: boolean;
  onToggleLike: (comment: Comment) => void;
  onDelete: (comment: Comment) => Promise<void>;
  onEdit: (comment: Comment, text: string) => Promise<void>;
};

/**
 * One reply in a thread (web `Comment/Comment.tsx`). Long-press your own reply to edit or delete it;
 * editing swaps the body for an inline box with Save / Cancel, like web.
 */
export const CommentRow = memo(function CommentRow({ comment, isAuthor, onToggleLike, onDelete, onEdit }: Props) {
  const { author } = comment;
  const name = author.name || author.username;
  const liked = comment.likes.length > 0;
  const openProfile = () => router.push(`/u/${encodeURIComponent(author.username)}`);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function confirmDelete() {
    Alert.alert('Delete reply?', 'This can’t be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { onDelete(comment).catch((e: unknown) => Alert.alert('Could not delete reply', e instanceof Error ? e.message : 'Try again.')); } },
    ]);
  }

  function startEdit() { setError(null); setDraft(postTextDraft(comment.text)); }

  function openMenu() {
    Alert.alert('Your reply', undefined, [
      { text: 'Edit', onPress: startEdit },
      { text: 'Delete', style: 'destructive', onPress: confirmDelete },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  async function persist(text: string) {
    setSaving(true); setError(null);
    try { await onEdit(comment, text); setDraft(null); } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your reply.'); } finally { setSaving(false); }
  }

  function save() {
    if (draft === null) return;
    const edit = postTextEdit(comment.text, draft);
    if (edit.text === comment.text) { setDraft(null); return; }
    if (edit.losesFormatting) {
      Alert.alert('Save as plain text?', 'Changing the text removes formatting and converts embedded links and mentions to plain text.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Save as plain text', onPress: () => void persist(edit.text) },
      ]);
      return;
    }
    void persist(edit.text);
  }

  const canSave = draft !== null && draft.trim().length > 0 && draft.length <= POST_MAX_LENGTH && !saving;

  return <Pressable
    accessibilityHint={isAuthor && draft === null ? 'Long press to edit or delete your reply' : undefined}
    accessibilityActions={isAuthor && draft === null ? [{ name: 'edit', label: 'Edit reply' }, { name: 'delete', label: 'Delete reply' }] : undefined}
    onAccessibilityAction={(event) => {
      if (event.nativeEvent.actionName === 'delete') confirmDelete();
      if (event.nativeEvent.actionName === 'edit') startEdit();
    }}
    onLongPress={isAuthor && draft === null ? openMenu : undefined}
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
      {draft !== null ? <View>
        <TextInput
          accessibilityLabel="Edit reply"
          autoFocus
          multiline
          value={draft}
          onChangeText={setDraft}
          editable={!saving}
          maxLength={POST_MAX_LENGTH}
          keyboardAppearance="dark"
          style={styles.editInput}
        />
        {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
        <View style={styles.editActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel editing" disabled={saving} hitSlop={6} onPress={() => setDraft(null)} style={styles.cancel}>
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Save reply" accessibilityState={{ disabled: !canSave }} disabled={!canSave} onPress={save} style={[styles.save, !canSave && styles.disabled]}>
            {saving ? <ActivityIndicator color={colors.ink} size="small" /> : <Text style={styles.saveText}>Save</Text>}
          </Pressable>
        </View>
      </View> : <RichText value={comment.text} style={styles.text} />}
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
  editInput: { marginTop: 6, minHeight: 60, maxHeight: 180, color: colors.ink, fontSize: 14, lineHeight: 20, backgroundColor: colors.surface, borderRadius: 12, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 8, textAlignVertical: 'top' },
  editActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 8, marginTop: 8 },
  cancel: { paddingHorizontal: 12, paddingVertical: 6 },
  cancelText: { color: colors.ink2, fontSize: 13, fontWeight: '600' },
  save: { minWidth: 64, height: 32, borderRadius: 16, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  saveText: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  disabled: { opacity: 0.5 },
  error: { color: colors.pink2, fontSize: 12, marginTop: 6 },
  like: { marginTop: 6, flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', minHeight: 28 },
  count: { color: colors.ink3, fontSize: 12 },
  liked: { color: colors.pink },
});
