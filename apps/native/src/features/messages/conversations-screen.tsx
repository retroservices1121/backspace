import type { Conversation } from '@backspace/api-client';
import { router, useFocusEffect } from 'expo-router';
import { memo, useCallback, useRef } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandHeader } from '@/components/brand-header';
import { MessagesIcon, PlusIcon } from '@/components/icons';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { useTabBarHeight } from '@/hooks/use-tab-bar-height';
import { ConversationAvatar } from './avatar';
import { conversationPreview, conversationTitle, formatListTime, lastActivity, otherMembers } from './messages-core';
import { useConversationList, useLeaveConversation, useMyId } from './use-messages';

/** Messages tab: the caller's conversations (web pages/messages mobile list). */
export function ConversationsScreen() {
  const insets = useSafeAreaInsets();
  const { height: tabBarHeight } = useTabBarHeight();
  const list = useConversationList();
  const meId = useMyId();
  const leave = useLeaveConversation();
  const { refetch } = list;

  // Previews go stale while a thread is open; refresh whenever the tab comes back into view.
  useFocusEffect(useCallback(() => { refetch().catch(() => undefined); }, [refetch]));

  const confirmLeave = useCallback((conversation: Conversation, title: string, onCancel?: () => void) => {
    Alert.alert('Leave conversation?', `You will no longer see messages with ${title}.`, [
      { text: 'Cancel', style: 'cancel', onPress: onCancel },
      { text: 'Leave', style: 'destructive', onPress: () => leave.mutate(conversation.id, { onError: (error) => Alert.alert('Could not leave', error instanceof Error ? error.message : 'Try again.') }) },
    ]);
  }, [leave]);

  let body;
  if (list.isLoading) body = <LoadingState label="Loading messages" />;
  else if (list.isError && !list.data) body = <EmptyState title="Messages are unavailable" message={list.error instanceof Error ? list.error.message : 'Something went wrong.'} onRetry={() => { refetch().catch(() => undefined); }} />;
  else body = <FlatList
    data={list.data ?? []}
    keyExtractor={(conversation) => conversation.id}
    renderItem={({ item }) => <ConversationRow conversation={item} meId={meId} onLeave={confirmLeave} />}
    ListEmptyComponent={<NoConversations />}
    contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + 24 }, !list.data?.length && styles.emptyContent]}
    scrollIndicatorInsets={{ bottom: tabBarHeight }}
    refreshControl={<RefreshControl refreshing={list.isRefetching && !list.isLoading} onRefresh={() => { refetch().catch(() => undefined); }} tintColor={colors.brand2} />}
  />;

  return <GestureHandlerRootView style={[styles.screen, { paddingTop: insets.top }]}>
    <View>
      <BrandHeader section="Messages" search={false} />
      <Pressable onPress={() => router.push('/messages/new')} hitSlop={8} style={styles.newButton} accessibilityRole="button" accessibilityLabel="New message">
        <PlusIcon color={colors.brand2} width={22} height={22} />
      </Pressable>
    </View>
    {body}
  </GestureHandlerRootView>;
}

type LeaveHandler = (conversation: Conversation, title: string, onCancel?: () => void) => void;

/** Swipe a row left to reveal "Leave" (web: swipe-to-leave on the mobile list). */
const ConversationRow = memo(function ConversationRow({ conversation, meId, onLeave }: { conversation: Conversation; meId: string | null; onLeave: LeaveHandler }) {
  const swipeable = useRef<SwipeableMethods>(null);
  const title = conversationTitle(conversation, meId);
  const preview = conversationPreview(conversation, meId);
  const when = conversation.messages?.length ? formatListTime(lastActivity(conversation)) : '';
  const open = () => router.push({ pathname: '/messages/[id]', params: { id: conversation.id } });
  const leave = () => onLeave(conversation, title, () => swipeable.current?.close());
  return <ReanimatedSwipeable
    ref={swipeable}
    friction={2}
    rightThreshold={40}
    overshootRight={false}
    renderRightActions={() => <Pressable onPress={leave} style={styles.leaveAction} accessibilityRole="button" accessibilityLabel={`Leave conversation with ${title}`}>
      <Text style={styles.leaveText}>Leave</Text>
    </Pressable>}
  >
    <Pressable
      onPress={open}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${preview}${when ? `. ${when}` : ''}`}
      accessibilityHint="Opens the conversation. Swipe left to leave it."
      accessibilityActions={[{ name: 'activate' }, { name: 'leave', label: 'Leave conversation' }]}
      onAccessibilityAction={(event) => (event.nativeEvent.actionName === 'leave' ? onLeave(conversation, title) : open())}
    >
      <ConversationAvatar others={otherMembers(conversation, meId)} />
      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          {when ? <Text style={styles.time}>{when}</Text> : null}
        </View>
        <Text style={styles.preview} numberOfLines={1}>{preview}</Text>
      </View>
    </Pressable>
  </ReanimatedSwipeable>;
});

/** Empty state (web: "No conversations yet. Tap + to start one."). */
function NoConversations() {
  return <View style={styles.empty}>
    <View style={styles.emptyIcon}><MessagesIcon color={colors.brand2} /></View>
    <Text style={styles.emptyTitle}>No conversations yet</Text>
    <Text style={styles.emptyCopy}>Tap + to start one.</Text>
    <Pressable onPress={() => router.push('/messages/new')} style={styles.cta} accessibilityRole="button" accessibilityLabel="Start a new message">
      <PlusIcon color={colors.ink} width={18} height={18} /><Text style={styles.ctaText}>New message</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  newButton: { position: 'absolute', right: 8, top: 8, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  content: { paddingTop: 4 },
  emptyContent: { flexGrow: 1 },
  row: { backgroundColor: colors.canvas, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  pressed: { backgroundColor: colors.surface },
  leaveAction: { width: 88, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.pink },
  leaveText: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  rowBody: { flex: 1, minWidth: 0 },
  rowTop: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  title: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '800' },
  time: { color: colors.ink3, fontSize: 12 },
  preview: { color: colors.ink3, fontSize: 14, marginTop: 3 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
  emptyIcon: { width: 60, height: 60, borderRadius: 19, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  emptyTitle: { color: colors.ink, fontSize: 21, fontWeight: '800', textAlign: 'center' },
  emptyCopy: { color: colors.ink3, fontSize: 14, lineHeight: 21, textAlign: 'center' },
  cta: { marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 999, backgroundColor: colors.brand, paddingHorizontal: 18, paddingVertical: 12 },
  ctaText: { color: colors.ink, fontWeight: '800', fontSize: 15 },
});
