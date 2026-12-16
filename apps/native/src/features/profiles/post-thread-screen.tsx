import type { ProfilePost, ProfileReply } from '@backspace/api-client';
import { type ReactNode, type RefObject, useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, type ListRenderItem, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { errorMessage } from './profile-core';
import { ProfilePostRow, ProfileReplyRow } from './profile-post-row';
import { ProfileTopBar } from './profile-top-bar';
import { useCreateReply, usePostThread, useThreadReplies } from './use-post-engagement';

/** Same cap as web's reply composer (`components/Comment/ReplyComposer.tsx` MAX_LEN). */
const MAX_REPLY_LENGTH = 12000;

type Row = { key: string; kind: 'post'; post: ProfilePost } | { key: string; kind: 'reply'; reply: ProfileReply } | { key: string; kind: 'status'; text: string };

/** A post with its replies and a reply box (web `/post/[uuid]`). Opened from profile post rows. */
export function PostThreadScreen({ uuid, focusReply }: { uuid: string; focusReply: boolean }) {
  const insets = useSafeAreaInsets();
  const post = usePostThread(uuid);
  const replies = useThreadReplies(post.data?.id);
  const inputRef = useRef<TextInput>(null);
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([post.refetch(), replies.refetch()]);
    } finally {
      setRefreshing(false);
    }
  }, [post, replies]);

  const rows = useMemo<Row[]>(() => {
    if (!post.data) return [];
    const list: Row[] = [{ key: 'post', kind: 'post', post: post.data }];
    if (replies.isPending) list.push({ key: 'status', kind: 'status', text: 'Loading replies…' });
    else if (replies.isError && !replies.data) list.push({ key: 'status', kind: 'status', text: 'Replies could not be loaded. Pull to refresh.' });
    else if ((replies.data ?? []).length === 0) list.push({ key: 'status', kind: 'status', text: 'No replies yet.' });
    for (const reply of replies.data ?? []) list.push({ key: `reply-${reply.id}`, kind: 'reply', reply });
    return list;
  }, [post.data, replies.isPending, replies.isError, replies.data]);

  const renderItem = useCallback<ListRenderItem<Row>>(({ item }) => {
    switch (item.kind) {
      case 'post': return <ProfilePostRow post={item.post} variant="detail" onReply={() => inputRef.current?.focus()} />;
      case 'reply': return <ProfileReplyRow reply={item.reply} showParent={false} />;
      case 'status': return <Text style={styles.status}>{item.text}</Text>;
    }
  }, []);

  let body: ReactNode;
  if (!uuid || post.isPending) {
    body = uuid ? <LoadingState label="Loading post" /> : <EmptyState title="Post unavailable" message="We could not tell which post to open." />;
  } else if (post.isError && !post.data) {
    body = <EmptyState title="Could not load this post" message={errorMessage(post.error)} onRetry={() => post.refetch()} />;
  } else if (!post.data) {
    body = <EmptyState title="This post isn't available" message="It may have been deleted, or you may not have access to it." />;
  } else {
    const canReply = post.data.canRead !== false && post.data.enableComments !== false;
    body = <>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.key}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand2} colors={[colors.brand2]} progressBackgroundColor={colors.surface} />}
      />
      {canReply
        ? <ReplyComposer postId={post.data.id} inputRef={inputRef} autoFocus={focusReply} bottomInset={insets.bottom} />
        : <Text style={[styles.closed, { paddingBottom: insets.bottom + 12 }]}>{post.data.canRead === false ? 'Replies are not available in the app.' : 'Replies are turned off for this post.'}</Text>}
    </>;
  }

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top }]}>
    <ProfileTopBar title="Post" />
    {body}
  </KeyboardAvoidingView>;
}

function ReplyComposer({ postId, inputRef, autoFocus, bottomInset }: { postId: string; inputRef: RefObject<TextInput | null>; autoFocus: boolean; bottomInset: number }) {
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const create = useCreateReply(postId);
  const trimmed = text.trim();
  const canSend = trimmed.length > 0 && trimmed.length <= MAX_REPLY_LENGTH && !create.isPending;

  function send() {
    if (!canSend) return;
    setError(null);
    create.mutate(trimmed, {
      onSuccess: () => setText(''),
      onError: (cause) => setError(errorMessage(cause, 'Your reply could not be sent. Try again.')),
    });
  }

  return <View style={[styles.composer, { paddingBottom: bottomInset + 8 }]}>
    {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    <View style={styles.composerRow}>
      <TextInput
        ref={inputRef}
        value={text}
        onChangeText={setText}
        autoFocus={autoFocus}
        editable={!create.isPending}
        multiline
        maxLength={MAX_REPLY_LENGTH}
        accessibilityLabel="Reply"
        placeholder="Post your reply"
        placeholderTextColor={colors.ink3}
        selectionColor={colors.brand2}
        style={styles.input}
      />
      <Pressable accessibilityRole="button" accessibilityLabel="Send reply" accessibilityState={{ disabled: !canSend, busy: create.isPending }} disabled={!canSend} onPress={send} style={[styles.send, !canSend && styles.sendDisabled]}>
        {create.isPending ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.sendText}>Reply</Text>}
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  status: { color: colors.ink3, fontSize: 14, textAlign: 'center', paddingHorizontal: 32, paddingVertical: 32 },
  closed: { color: colors.ink3, fontSize: 13, textAlign: 'center', paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.canvas, paddingHorizontal: 12, paddingTop: 8, gap: 6 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, minHeight: 40, maxHeight: 120, borderRadius: 20, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, color: colors.ink, fontSize: 15, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10 },
  send: { minWidth: 72, height: 40, borderRadius: 20, backgroundColor: colors.brand, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.45 },
  sendText: { color: colors.ink, fontWeight: '800', fontSize: 14 },
  error: { color: colors.pink2, fontSize: 13 },
});
