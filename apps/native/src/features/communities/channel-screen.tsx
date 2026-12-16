import type { Channel, ChannelMessage, Community } from '@backspace/api-client';
import { memo, useCallback, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { UserAvatar } from './avatars';
import { type ChannelAccess, channelAccess, formatMessageTime, type Identity, isContinuation, isPostMessage, MAX_MESSAGE_LENGTH, plainText } from './community-core';
import { CloseIcon, HashIcon, SendIcon } from './icons';
import { LockedNotice } from './locked-notice';
import { StackHeader } from './stack-header';
import { useChannelChat } from './use-channel-chat';
import { useCommunity } from './use-communities';

export function ChannelScreen({ uuid, channelUuid }: { uuid: string; channelUuid: string }) {
  const insets = useSafeAreaInsets();
  const state = useCommunity(uuid, true);
  const { community } = state;
  const channel = community?.channels?.find((item) => item.uuid === channelUuid);
  const access = channel ? channelAccess(channel, state.role) : null;

  let body;
  if (!community && state.isLoading) body = <LoadingState label="Loading room" />;
  else if (state.isError) body = <EmptyState title="Could not verify room access" message="Check your connection and try again." onRetry={() => { void state.refetch(); }} />;
  else if (!state.isMember || !community || !channel || !access) body = <EmptyState title="Room unavailable" message={community ? 'This room no longer exists.' : 'Join this community to open its rooms.'} onRetry={() => { state.refetch().catch(() => undefined); }} />;
  else if (!access.canRead) body = <LockedNotice title={access.title} message={access.message} />;
  else body = <ChannelChat community={community} channel={channel} access={access} me={state.me} />;

  return <KeyboardAvoidingView style={[styles.screen, { paddingTop: insets.top }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <StackHeader title={channel?.name ?? 'Room'} subtitle={community?.name} icon={<HashIcon color={colors.brand2} width={18} height={18} />} />
    {body}
    {/* The composer owns the bottom inset when it is shown; otherwise keep content off the home indicator. */}
    {access?.canRead ? null : <View style={{ height: insets.bottom }} />}
  </KeyboardAvoidingView>;
}

type ReadableAccess = Extract<ChannelAccess, { canRead: true }>;

function ChannelChat({ community, channel, access, me }: { community: Community; channel: Channel; access: ReadableAccess; me: Identity | null }) {
  const insets = useSafeAreaInsets();
  const chat = useChannelChat({ channelId: channel.id, channelUuid: channel.uuid, communityUuid: community.uuid, enabled: true });
  const { query, messages } = chat;
  const [editing, setEditing] = useState<ChannelMessage | null>(null);
  // A rejected write disables only the composer; the conversation stays readable.
  const canWrite = access.canWrite && !chat.writeDenied;
  const readOnlyTitle = access.canWrite ? 'Posting unavailable' : access.title;
  const readOnlyMessage = access.canWrite ? 'You can no longer post in this room.' : access.message;

  const isMine = useCallback((message: ChannelMessage) => Boolean(me && ((me.id && message.authorId === me.id) || (me.uuid && message.author?.uuid === me.uuid))), [me]);

  // Post-backed messages are managed as posts; chat edit/delete would detach them from the community.
  const canManage = useCallback((message: ChannelMessage) => isMine(message) && !isPostMessage(message), [isMine]);

  const onLongPress = useCallback((message: ChannelMessage) => {
    if (!canManage(message)) return;
    Alert.alert('Your message', undefined, [
      ...(canWrite ? [{ text: 'Edit', onPress: () => setEditing(message) }] : []),
      { text: 'Delete', style: 'destructive', onPress: () => Alert.alert('Delete message?', 'This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => chat.remove.mutate(message.uuid, { onError: (error) => Alert.alert('Could not delete', error instanceof Error ? error.message : 'Try again.') }) },
      ]) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [canWrite, canManage, chat.remove]);

  if (chat.denied) {
    return <View style={[styles.list, { paddingBottom: insets.bottom }]}>
      <EmptyState title="Room unavailable" message="You no longer have access to this room." />
    </View>;
  }

  let list;
  if (query.isLoading) list = <LoadingState label="Loading messages" />;
  else if (query.isError && !messages.length) list = <EmptyState title="Messages unavailable" message={query.error instanceof Error ? query.error.message : 'Something went wrong.'} onRetry={() => { query.refetch().catch(() => undefined); }} />;
  else if (!messages.length) list = <EmptyState title={`Welcome to #${channel.name}`} message={canWrite ? 'No messages yet. Say hi.' : 'No messages yet.'} />;
  else list = <FlatList
    inverted
    data={messages}
    keyExtractor={(message) => message.uuid}
    renderItem={({ item, index }) => <MessageRow message={item} continued={isContinuation(item, messages[index + 1])} mine={canManage(item)} canWrite={canWrite} onLongPress={onLongPress} />}
    onEndReached={() => { if (query.hasNextPage && !query.isFetching) query.fetchNextPage().catch(() => undefined); }}
    onEndReachedThreshold={0.4}
    ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator color={colors.brand2} style={styles.older} /> : null}
    contentContainerStyle={styles.listContent}
    keyboardDismissMode="interactive"
    keyboardShouldPersistTaps="handled"
  />;

  return <>
    <View style={styles.list}>{list}</View>
    {canWrite
      ? <Composer channelName={channel.name} editing={editing} onCancelEdit={() => setEditing(null)} chat={chat} bottomInset={insets.bottom} />
      : <View style={[styles.readOnly, { paddingBottom: insets.bottom + 12 }]} accessibilityRole="text"><Text style={styles.readOnlyTitle}>{readOnlyTitle}</Text><Text style={styles.readOnlyText}>{readOnlyMessage}</Text></View>}
  </>;
}

const MessageRow = memo(function MessageRow({ message, continued, mine, canWrite, onLongPress }: { message: ChannelMessage; continued: boolean; mine: boolean; canWrite: boolean; onLongPress: (message: ChannelMessage) => void }) {
  const author = message.author;
  const name = author?.name || author?.username || 'Backspace member';
  const time = formatMessageTime(message.createdAt);
  const text = plainText(message.text);
  return <Pressable onLongPress={mine ? () => onLongPress(message) : undefined} delayLongPress={350} style={({ pressed }) => [styles.message, continued && styles.continued, pressed && mine && styles.pressed]}
    accessibilityLabel={`${name}, ${time}: ${text}`} accessibilityHint={mine ? (canWrite ? 'Long press to edit or delete' : 'Long press to delete') : undefined}>
    <View style={styles.avatarColumn}>{continued ? null : <UserAvatar user={author} size={36} />}</View>
    <View style={styles.messageBody}>
      {continued ? null : <View style={styles.messageHeader}>
        <Text style={styles.author} numberOfLines={1}>{name}</Text>
        <Text style={styles.time}>{time}</Text>
      </View>}
      <Text style={styles.text} selectable>{text}</Text>
    </View>
  </Pressable>;
});

function Composer({ channelName, editing, onCancelEdit, chat, bottomInset }: { channelName: string; editing: ChannelMessage | null; onCancelEdit: () => void; chat: ReturnType<typeof useChannelChat>; bottomInset: number }) {
  const [draft, setDraft] = useState('');
  const [editDraft, setEditDraft] = useState<{ uuid: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Start editing: load the message text once per edited message (render-time sync, no effect needed).
  if (editing && editDraft?.uuid !== editing.uuid) setEditDraft({ uuid: editing.uuid, text: plainText(editing.text) });
  if (!editing && editDraft) setEditDraft(null);

  const value = editDraft ? editDraft.text : draft;
  const setValue = (text: string) => (editDraft ? setEditDraft({ ...editDraft, text }) : setDraft(text));
  const busy = chat.send.isPending || chat.edit.isPending;
  const canSend = value.trim().length > 0 && !busy;

  const submit = () => {
    if (!canSend) return;
    setError(null);
    const text = value.trim();
    const onError = (failure: Error) => setError(failure.message || 'Could not send. Try again.');
    if (editDraft) chat.edit.mutate({ uuid: editDraft.uuid, text }, { onSuccess: onCancelEdit, onError });
    else chat.send.mutate(text, { onSuccess: () => setDraft(''), onError });
  };

  return <View style={[styles.composer, { paddingBottom: Math.max(bottomInset, 10) }]}>
    {editDraft ? <View style={styles.editing}>
      <Text style={styles.editingText}>Editing message</Text>
      <Pressable onPress={onCancelEdit} hitSlop={8} accessibilityRole="button" accessibilityLabel="Cancel editing"><CloseIcon color={colors.ink3} width={18} height={18} /></Pressable>
    </View> : null}
    {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    <View style={styles.inputRow}>
      <TextInput value={value} onChangeText={setValue} placeholder={`Message #${channelName}`} placeholderTextColor={colors.ink3} style={styles.input} multiline maxLength={MAX_MESSAGE_LENGTH} editable={!busy} accessibilityLabel={editDraft ? 'Edit message' : `Message #${channelName}`} />
      <Pressable onPress={submit} disabled={!canSend} style={[styles.send, !canSend && styles.sendDisabled]} accessibilityRole="button" accessibilityLabel={editDraft ? 'Save edit' : 'Send message'} accessibilityState={{ disabled: !canSend, busy }}>
        {busy ? <ActivityIndicator color={colors.ink} size="small" /> : <SendIcon color={colors.ink} width={20} height={20} />}
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  list: { flex: 1 },
  listContent: { paddingVertical: 10 },
  older: { marginVertical: 14 },
  message: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 2 },
  continued: { paddingTop: 2 },
  pressed: { backgroundColor: colors.surface },
  avatarColumn: { width: 36 },
  messageBody: { flex: 1, minWidth: 0 },
  messageHeader: { flexDirection: 'row', alignItems: 'baseline', gap: 8, marginBottom: 2 },
  author: { flexShrink: 1, color: colors.ink, fontSize: 14, fontWeight: '800' },
  time: { color: colors.ink3, fontSize: 11 },
  text: { color: colors.ink2, fontSize: 15, lineHeight: 21 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.canvasRaised, paddingHorizontal: 12, paddingTop: 10 },
  editing: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  editingText: { color: colors.brand2, fontSize: 12, fontWeight: '800' },
  error: { color: colors.pink2, fontSize: 12, marginBottom: 8 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, minHeight: 42, maxHeight: 140, borderRadius: 21, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, color: colors.ink, fontSize: 15, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10 },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.45 },
  readOnly: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.canvasRaised, paddingHorizontal: 16, paddingTop: 12, alignItems: 'center' },
  readOnlyTitle: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  readOnlyText: { color: colors.ink3, fontSize: 12, lineHeight: 17, textAlign: 'center', marginTop: 3 },
});
