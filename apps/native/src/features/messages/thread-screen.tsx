import type { DirectMessage, DmUser } from '@backspace/api-client';
import { isApiError } from '@backspace/api-client';
import { router } from 'expo-router';
import { memo, useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { Image } from 'expo-image';
import { ConversationAvatar, UserAvatar } from './avatar';
import { CloseIcon, MoreIcon, SendIcon } from './icons';
import { attachmentKind, conversationTitle, displayName, formatMessageTime, isContinuation, isOwnMessage, MAX_MESSAGE_LENGTH, memberCountLabel, memberHandles, messageSummary, otherMembers, plainText } from './messages-core';
import { MessagesStackHeader } from './stack-header';
import { useMediaUri } from '@/lib/media/media-url';
import { useConversationThread, useLeaveConversation, useMyId } from './use-messages';

/** One conversation (web components/messages/Conversation): members header, inverted thread, composer. */
export function ThreadScreen({ conversationId }: { conversationId: string }) {
  const insets = useSafeAreaInsets();
  const meId = useMyId();
  const thread = useConversationThread(conversationId);
  const { query, conversation, messages } = thread;
  const leave = useLeaveConversation();
  const [editing, setEditing] = useState<DirectMessage | null>(null);

  const members = useMemo(() => conversation?.members ?? [], [conversation]);
  const others = useMemo(() => otherMembers({ members }, meId), [members, meId]);
  const usersById = useMemo(() => new Map(members.map((member) => [member.id, member])), [members]);
  const title = conversation ? conversationTitle({ ...conversation, members }, meId) : 'Conversation';
  const subtitle = conversation ? `${memberHandles(others) || 'Just you'} · ${memberCountLabel(members.length)}` : undefined;
  const isGroup = others.length > 1;

  const openMenu = () => Alert.alert(title, undefined, [
    { text: 'Add people', onPress: () => router.push({ pathname: '/messages/new', params: { conversationId } }) },
    { text: 'Leave conversation', style: 'destructive', onPress: () => Alert.alert('Leave conversation?', 'You will no longer see these messages.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => leave.mutate(conversationId, {
        onSuccess: () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/messages')),
        onError: (error) => Alert.alert('Could not leave', error instanceof Error ? error.message : 'Try again.'),
      }) },
    ]) },
    { text: 'Cancel', style: 'cancel' },
  ]);

  const onLongPress = useCallback((message: DirectMessage) => {
    Alert.alert('Your message', undefined, [
      { text: 'Edit', onPress: () => setEditing(message) },
      { text: 'Delete', style: 'destructive', onPress: () => Alert.alert('Delete message?', 'This cannot be undone.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => thread.remove.mutate(message.id, { onError: (error) => Alert.alert('Could not delete', error instanceof Error ? error.message : 'Try again.') }) },
      ]) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }, [thread.remove]);

  const missing = thread.unavailable || (query.isError && isApiError(query.error) && query.error.status === 400);
  let list;
  if (missing) list = <EmptyState title="Conversation unavailable" message="It may have been deleted, or you are no longer a member." />;
  else if (query.isLoading) list = <LoadingState label="Loading conversation" />;
  else if (query.isError && !messages.length) list = <EmptyState title="Messages unavailable" message={query.error instanceof Error ? query.error.message : 'Something went wrong.'} onRetry={() => { query.refetch().catch(() => undefined); }} />;
  else if (!messages.length) list = <EmptyState title="No messages yet" message={others.length ? `Say hi to ${others.map(displayName).join(', ')}.` : 'Add people to start chatting.'} />;
  else list = <FlatList
    inverted
    data={messages}
    keyExtractor={(message) => message.id}
    renderItem={({ item, index }) => <Bubble
      message={item}
      author={usersById.get(item.authorId)}
      mine={isOwnMessage(item, meId)}
      continued={isContinuation(item, messages[index + 1])}
      showName={isGroup}
      onLongPress={onLongPress}
    />}
    onEndReached={() => { if (thread.hasOlder && !thread.olderFailed) thread.loadOlder(); }}
    onEndReachedThreshold={0.4}
    ListFooterComponent={<OlderFooter loading={thread.loadingOlder} failed={thread.olderFailed && thread.hasOlder} onRetry={thread.loadOlder} />}
    contentContainerStyle={styles.listContent}
    keyboardDismissMode="interactive"
    keyboardShouldPersistTaps="handled"
  />;

  // Cached data from an earlier visit may list stale members: only compose once this visit has
  // confirmed the current membership with the server (so the header names everyone who will read it).
  const canCompose = thread.verified && !missing;
  const checking = Boolean(conversation) && !missing && !thread.verified;
  return <KeyboardAvoidingView style={[styles.screen, { paddingTop: insets.top }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <MessagesStackHeader
      title={title}
      subtitle={subtitle}
      leading={conversation ? <ConversationAvatar others={others} size={34} /> : null}
      right={canCompose ? <Pressable onPress={openMenu} hitSlop={8} style={styles.menu} accessibilityRole="button" accessibilityLabel="Conversation options">
        <MoreIcon color={colors.ink2} />
      </Pressable> : null}
    />
    <View style={styles.list}>{list}</View>
    {canCompose
      ? <Composer editing={editing} onCancelEdit={() => setEditing(null)} thread={thread} bottomInset={insets.bottom} placeholder={others.length === 1 ? `Message ${displayName(others[0])}` : 'Message'} />
      : checking
        ? <MembershipCheck failed={query.isError && !query.isFetching} onRetry={() => { query.refetch().catch(() => undefined); }} bottomInset={insets.bottom} />
        : <View style={{ height: insets.bottom }} />}
  </KeyboardAvoidingView>;
}

/** Shown instead of the composer while the conversation's current members are being confirmed. */
function MembershipCheck({ failed, onRetry, bottomInset }: { failed: boolean; onRetry: () => void; bottomInset: number }) {
  return <View style={[styles.composer, styles.checking, { paddingBottom: Math.max(bottomInset, 10) }]}>
    {failed ? <>
      <Text style={styles.olderErrorText}>Could not refresh this conversation.</Text>
      <Pressable onPress={onRetry} hitSlop={8} style={({ pressed }) => [styles.retry, pressed && styles.retryPressed]} accessibilityRole="button" accessibilityLabel="Retry loading conversation">
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </> : <>
      <ActivityIndicator color={colors.brand2} size="small" />
      <Text style={styles.olderErrorText}>Checking conversation…</Text>
    </>}
  </View>;
}

const Bubble = memo(function Bubble({ message, author, mine, continued, showName, onLongPress }: {
  message: DirectMessage; author: DmUser | undefined; mine: boolean; continued: boolean; showName: boolean; onLongPress: (message: DirectMessage) => void;
}) {
  const text = plainText(message.text).trim();
  const media = message.media ?? [];
  const time = formatMessageTime(message.createdAt);
  const name = mine ? 'You' : displayName(author);
  return <View style={[styles.bubbleRow, mine ? styles.rowMine : styles.rowTheirs, continued && styles.rowContinued]}>
    {mine ? null : <View style={styles.avatarSlot}>{continued ? null : <UserAvatar user={author} size={30} />}</View>}
    <View style={[styles.bubbleColumn, mine ? styles.columnMine : styles.columnTheirs]}>
      {!mine && showName && !continued ? <Text style={styles.name} numberOfLines={1}>{name}</Text> : null}
      <Pressable
        onLongPress={mine ? () => onLongPress(message) : undefined}
        delayLongPress={350}
        style={({ pressed }) => [styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs, pressed && mine && styles.bubblePressed]}
        accessibilityLabel={`${name}, ${time}: ${messageSummary(message)}`}
        accessibilityHint={mine ? 'Long press to edit or delete' : undefined}
        accessibilityActions={mine ? [{ name: 'longpress', label: 'Edit or delete' }] : undefined}
        onAccessibilityAction={mine ? () => onLongPress(message) : undefined}
      >
        {media.map((item, index) => <Attachment key={item.id ?? `${item.path}-${index}`} media={item} />)}
        {text ? <Text style={[styles.text, mine && styles.textMine, media.length > 0 && styles.textAfterMedia]} selectable>{text}</Text> : null}
      </Pressable>
      {continued ? null : <Text style={[styles.time, mine && styles.timeMine]}>{time}</Text>}
    </View>
  </View>;
});

/** Top-of-thread footer (the list is inverted): spinner while loading older messages, retry after a failure. */
function OlderFooter({ loading, failed, onRetry }: { loading: boolean; failed: boolean; onRetry: () => void }) {
  if (loading) return <ActivityIndicator color={colors.brand2} style={styles.older} />;
  if (!failed) return null;
  return <View style={styles.olderError}>
    <Text style={styles.olderErrorText}>Could not load earlier messages.</Text>
    <Pressable onPress={onRetry} hitSlop={8} style={({ pressed }) => [styles.retry, pressed && styles.retryPressed]} accessibilityRole="button" accessibilityLabel="Retry loading earlier messages">
      <Text style={styles.retryText}>Retry</Text>
    </Pressable>
  </View>;
}

/** Inline image, or a neutral chip for video / other files and media the app cannot load. */
function Attachment({ media }: { media: NonNullable<DirectMessage['media']>[number] }) {
  const uri = useMediaUri(media);
  const kind = attachmentKind(media);
  if (uri && kind === 'image') {
    return <Image source={{ uri }} style={styles.image} contentFit="cover" accessible accessibilityLabel="Photo" accessibilityIgnoresInvertColors />;
  }
  const label = !uri ? 'Attachment unavailable' : kind === 'video' ? 'Video attachment' : 'File attachment';
  return <View style={styles.attachment}><Text style={styles.attachmentText}>{label}</Text></View>;
}

function Composer({ editing, onCancelEdit, thread, bottomInset, placeholder }: {
  editing: DirectMessage | null; onCancelEdit: () => void; thread: ReturnType<typeof useConversationThread>; bottomInset: number; placeholder: string;
}) {
  const [draft, setDraft] = useState('');
  const [editDraft, setEditDraft] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Load the edited message's text once per message (render-time sync, no effect needed).
  if (editing && editDraft?.id !== editing.id) setEditDraft({ id: editing.id, text: plainText(editing.text) });
  if (!editing && editDraft) setEditDraft(null);

  const value = editDraft ? editDraft.text : draft;
  const setValue = (text: string) => (editDraft ? setEditDraft({ ...editDraft, text }) : setDraft(text));
  const busy = thread.send.isPending || thread.edit.isPending;
  const canSend = value.trim().length > 0 && !busy;

  const submit = () => {
    if (!canSend) return;
    setError(null);
    const text = value.trim();
    const onError = (failure: Error) => setError(failure.message || 'Could not send. Try again.');
    if (editDraft) thread.edit.mutate({ id: editDraft.id, text }, { onSuccess: onCancelEdit, onError });
    else thread.send.mutate(text, { onSuccess: () => setDraft(''), onError });
  };

  return <View style={[styles.composer, { paddingBottom: Math.max(bottomInset, 10) }]}>
    {editDraft ? <View style={styles.editing}>
      <Text style={styles.editingText}>Editing message</Text>
      <Pressable onPress={onCancelEdit} hitSlop={8} accessibilityRole="button" accessibilityLabel="Cancel editing"><CloseIcon color={colors.ink3} width={18} height={18} /></Pressable>
    </View> : null}
    {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    <View style={styles.inputRow}>
      <TextInput value={value} onChangeText={setValue} placeholder={placeholder} placeholderTextColor={colors.ink3} style={styles.input} multiline maxLength={MAX_MESSAGE_LENGTH} editable={!busy} accessibilityLabel={editDraft ? 'Edit message' : placeholder} />
      <Pressable onPress={submit} disabled={!canSend} style={[styles.send, !canSend && styles.sendDisabled]} accessibilityRole="button" accessibilityLabel={editDraft ? 'Save edit' : 'Send message'} accessibilityState={{ disabled: !canSend, busy }}>
        {busy ? <ActivityIndicator color={colors.ink} size="small" /> : <SendIcon color={colors.ink} width={20} height={20} />}
      </Pressable>
    </View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  menu: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  list: { flex: 1 },
  listContent: { paddingVertical: 12 },
  older: { marginVertical: 14 },
  olderError: { alignItems: 'center', gap: 8, marginVertical: 14 },
  olderErrorText: { color: colors.ink3, fontSize: 13 },
  retry: { paddingHorizontal: 14, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface },
  retryPressed: { opacity: 0.7 },
  retryText: { color: colors.brand2, fontSize: 13, fontWeight: '700' },
  bubbleRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, marginTop: 10 },
  rowContinued: { marginTop: 3 },
  rowMine: { justifyContent: 'flex-end' },
  rowTheirs: { justifyContent: 'flex-start' },
  avatarSlot: { width: 30, marginBottom: 18 },
  bubbleColumn: { maxWidth: '78%' },
  columnMine: { alignItems: 'flex-end' },
  columnTheirs: { alignItems: 'flex-start' },
  name: { color: colors.ink3, fontSize: 12, fontWeight: '700', marginBottom: 3, marginLeft: 4 },
  bubble: { borderRadius: 18, paddingHorizontal: 13, paddingVertical: 9 },
  bubbleMine: { backgroundColor: colors.brand, borderBottomRightRadius: 6 },
  bubbleTheirs: { backgroundColor: colors.surfaceRaised, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderBottomLeftRadius: 6 },
  bubblePressed: { opacity: 0.8 },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  textMine: { color: colors.ink },
  textAfterMedia: { marginTop: 6 },
  image: { width: 220, height: 220, borderRadius: 12, marginVertical: 2, backgroundColor: colors.surface },
  attachment: { borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.lineStrong, paddingHorizontal: 10, paddingVertical: 8, marginVertical: 2 },
  attachmentText: { color: colors.ink2, fontSize: 13, fontWeight: '600' },
  time: { color: colors.ink3, fontSize: 11, marginTop: 4, marginLeft: 4 },
  timeMine: { marginLeft: 0, marginRight: 4 },
  composer: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, backgroundColor: colors.canvasRaised, paddingHorizontal: 12, paddingTop: 10 },
  checking: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  editing: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  editingText: { color: colors.brand2, fontSize: 12, fontWeight: '800' },
  error: { color: colors.pink2, fontSize: 12, marginBottom: 8 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, minHeight: 42, maxHeight: 140, borderRadius: 21, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface, color: colors.ink, fontSize: 15, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10 },
  send: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { opacity: 0.45 },
});
