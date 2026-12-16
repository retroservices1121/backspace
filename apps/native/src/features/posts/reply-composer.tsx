import { forwardRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors } from '@/constants/theme';
import { POST_MAX_LENGTH } from './post-targets-core';
import { useCreateComment } from './use-comments';

/** Docked reply box under a thread (web `Comment/ReplyComposer.tsx`). */
export const ReplyComposer = forwardRef<TextInput, { postId: string; replyTo: string; bottomInset: number; autoFocus?: boolean }>(function ReplyComposer({ postId, replyTo, bottomInset, autoFocus }, ref) {
  const [text, setText] = useState('');
  const create = useCreateComment(postId);
  const canSend = text.trim().length > 0 && text.length <= POST_MAX_LENGTH && !create.isPending;

  function send() {
    if (!canSend) return;
    create.mutate(text.trim(), { onSuccess: () => setText('') });
  }

  return <View style={[styles.root, { paddingBottom: Math.max(bottomInset, 10) }]}>
    {create.isError ? <Text accessibilityRole="alert" style={styles.error}>{create.error instanceof Error ? create.error.message : 'Could not post your reply.'}</Text> : null}
    <View style={styles.row}>
      <TextInput
        ref={ref}
        autoFocus={autoFocus}
        accessibilityLabel={`Reply to @${replyTo}`}
        value={text}
        onChangeText={setText}
        editable={!create.isPending}
        placeholder="Post your reply"
        placeholderTextColor={colors.ink3}
        maxLength={POST_MAX_LENGTH}
        multiline
        style={styles.input}
        keyboardAppearance="dark"
      />
      <Pressable accessibilityRole="button" accessibilityLabel="Send reply" accessibilityState={{ disabled: !canSend }} disabled={!canSend} onPress={send} style={[styles.send, !canSend && styles.disabled]}>
        {create.isPending ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.sendText}>Reply</Text>}
      </Pressable>
    </View>
  </View>;
});

const styles = StyleSheet.create({
  root: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.canvasRaised, paddingHorizontal: 12, paddingTop: 10 },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  input: { flex: 1, minHeight: 40, maxHeight: 140, color: colors.ink, fontSize: 15, backgroundColor: colors.surface, borderRadius: 20, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10 },
  send: { minHeight: 40, minWidth: 72, borderRadius: 20, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  sendText: { color: colors.ink, fontWeight: '800', fontSize: 14 },
  disabled: { opacity: 0.5 },
  error: { color: colors.pink2, fontSize: 12, marginBottom: 6 },
});
