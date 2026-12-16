import { getConversation, type DmUser } from '@backspace/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SearchIcon } from '@/components/icons';
import { colors } from '@/constants/theme';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { apiClient } from '@/lib/api/client';
import { conversationKeys } from '@/lib/api/query-keys';
import { UserAvatar } from './avatar';
import { CheckIcon, CloseIcon } from './icons';
import { conversationTitle, displayName, filterCandidates, memberHandles, toggleSelection } from './messages-core';
import { MessagesStackHeader } from './stack-header';
import { AddMembersError, useAddConversationMembers, useMyId, useStartConversation, useUserSearch } from './use-messages';

/**
 * Pick people by username search, then start a conversation (web `newConversation` + member adds).
 * With `conversationId`, adds the picked people to that conversation instead.
 */
export function NewMessageScreen({ conversationId }: { conversationId?: string }) {
  const insets = useSafeAreaInsets();
  const target = useQuery({
    queryKey: [...conversationKeys.thread(conversationId ?? ''), 'picker'],
    queryFn: () => getConversation(apiClient, conversationId ?? ''),
    enabled: !!conversationId,
    staleTime: 0,
    retry: false,
  });
  const meId = useMyId();
  const [text, setText] = useState('');
  const [selected, setSelected] = useState<DmUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const search = useUserSearch(text);
  const start = useStartConversation();
  const add = useAddConversationMembers(conversationId ?? '');
  const busy = start.isPending || add.isPending;

  const existingIds = useMemo(() => target.data?.members.map((member) => member.id) ?? [], [target.data]);
  // Results for the previous text are hidden while the new text is debouncing, so a tap cannot pick
  // someone who does not match what was typed.
  const results = useMemo(
    () => (search.settling ? [] : filterCandidates(search.data, meId, existingIds)),
    [search.settling, search.data, meId, existingIds],
  );
  const selectedIds = useMemo(() => new Set(selected.map((user) => user.id)), [selected]);

  if (conversationId && (!target.isFetchedAfterMount || !target.data || target.isError)) {
    return <View style={[styles.screen, { paddingTop: insets.top }]}>
      <MessagesStackHeader title="Add people" backLabel="Cancel" />
      {target.isError
        ? <EmptyState title="Conversation unavailable" message="Could not load the members." onRetry={() => void target.refetch()} />
        : <LoadingState label="Loading conversation" />}
    </View>;
  }

  const toggle = (user: DmUser) => { if (busy) return; setError(null); setSelected((current) => toggleSelection(current, user)); };

  const submit = () => {
    if (!selected.length || busy) return;
    setError(null);
    if (conversationId) {
      add.mutate(selected, {
        onSuccess: () => router.back(),
        onError: (failure) => setError(failure.message || 'Could not add people. Try again.'),
      });
      return;
    }
    start.mutate(selected, {
      onSuccess: (id) => router.replace({ pathname: '/messages/[id]', params: { id } }),
      onError: (failure) => {
        // Some people were added: open the conversation anyway and say who is missing.
        if (failure instanceof AddMembersError && failure.conversationId) {
          router.replace({ pathname: '/messages/[id]', params: { id: failure.conversationId } });
          Alert.alert('Some people were not added', failure.message);
          return;
        }
        setError(failure.message || 'Could not start the conversation. Try again.');
      },
    });
  };

  const actionLabel = conversationId ? 'Add' : 'Chat';
  const query = search.query;
  let emptyCopy: string | null = null;
  if (!query) emptyCopy = 'Search for people by username or name.';
  else if (!search.isFetching && !search.settling && search.isError) emptyCopy = 'Search is unavailable right now. Try again.';
  else if (!search.isFetching && !search.settling && !results.length) emptyCopy = `No people match “${query}”.`;

  return <KeyboardAvoidingView style={[styles.screen, { paddingTop: insets.top }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <MessagesStackHeader
      title={conversationId ? 'Add people' : 'New message'}
      backLabel="Cancel"
      right={<Pressable onPress={submit} disabled={!selected.length || busy} style={[styles.action, (!selected.length || busy) && styles.actionDisabled]} accessibilityRole="button" accessibilityLabel={conversationId ? 'Add selected people' : 'Start conversation'} accessibilityState={{ disabled: !selected.length || busy, busy }}>
        {busy ? <ActivityIndicator color={colors.ink} size="small" /> : <Text style={styles.actionText}>{actionLabel}</Text>}
      </Pressable>}
    />
    {conversationId && target.data ? <View style={styles.target}>
      <Text style={styles.name} numberOfLines={2}>{conversationTitle(target.data, meId)}</Text>
      <Text style={styles.handle} numberOfLines={2}>{memberHandles(target.data.members)}</Text>
      <Text style={styles.handle}>New members can read earlier messages.</Text>
    </View> : null}
    <View style={styles.searchRow}>
      <SearchIcon color={colors.ink3} width={18} height={18} />
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="Search by @username"
        placeholderTextColor={colors.ink3}
        style={styles.searchInput}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus
        returnKeyType="search"
        accessibilityLabel="Search people"
      />
      {search.isFetching ? <ActivityIndicator color={colors.brand2} size="small" /> : null}
    </View>
    {selected.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} keyboardShouldPersistTaps="handled" style={styles.chipBar}>
      {selected.map((user) => <Pressable key={user.id} onPress={() => toggle(user)} disabled={busy} style={[styles.chip, busy && styles.chipDisabled]} accessibilityRole="button" accessibilityLabel={`Remove ${displayName(user)}`} accessibilityState={{ disabled: busy }}>
        <UserAvatar user={user} size={22} />
        <Text style={styles.chipText} numberOfLines={1}>@{user.username}</Text>
        <CloseIcon color={colors.ink2} width={14} height={14} />
      </Pressable>)}
    </ScrollView> : null}
    {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
    <FlatList
      data={results}
      keyExtractor={(user) => user.id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      renderItem={({ item }) => {
        const picked = selectedIds.has(item.id);
        return <Pressable onPress={() => toggle(item)} disabled={busy} style={({ pressed }) => [styles.row, pressed && styles.pressed, busy && styles.rowDisabled]} accessibilityRole="checkbox" accessibilityState={{ checked: picked, disabled: busy }} accessibilityLabel={`${displayName(item)}, @${item.username}`}>
          <UserAvatar user={item} size={42} />
          <View style={styles.rowBody}>
            <Text style={styles.name} numberOfLines={1}>{item.name?.trim() || item.username}</Text>
            <Text style={styles.handle} numberOfLines={1}>@{item.username}</Text>
          </View>
          <View style={[styles.check, picked && styles.checkOn]}>{picked ? <CheckIcon color={colors.ink} width={16} height={16} /> : null}</View>
        </Pressable>;
      }}
      ListEmptyComponent={emptyCopy ? <Text style={styles.empty}>{emptyCopy}</Text> : null}
    />
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  action: { minWidth: 64, height: 34, borderRadius: 17, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, marginRight: 4 },
  actionDisabled: { opacity: 0.45 },
  actionText: { color: colors.ink, fontWeight: '800', fontSize: 14 },
  target: { paddingHorizontal: 16, paddingTop: 8 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, margin: 12, paddingHorizontal: 14, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.lineStrong, backgroundColor: colors.surface },
  searchInput: { flex: 1, color: colors.ink, fontSize: 15, paddingVertical: 0 },
  chipBar: { flexGrow: 0 },
  chips: { gap: 8, paddingHorizontal: 12, paddingBottom: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, backgroundColor: colors.brandSoft, paddingLeft: 4, paddingRight: 10, height: 30 },
  chipText: { color: colors.ink, fontSize: 13, fontWeight: '700', maxWidth: 140 },
  error: { color: colors.pink2, fontSize: 13, paddingHorizontal: 16, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  pressed: { backgroundColor: colors.surface },
  rowDisabled: { opacity: 0.5 },
  chipDisabled: { opacity: 0.5 },
  rowBody: { flex: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  handle: { color: colors.ink3, fontSize: 13, marginTop: 2 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
  checkOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  empty: { color: colors.ink3, fontSize: 14, textAlign: 'center', paddingHorizontal: 32, paddingTop: 32, lineHeight: 21 },
});
