import type { PublicUser } from '@backspace/api-client';
import { router } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, type ListRenderItem, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SearchIcon } from '@/components/icons';
import { EmptyState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { CloseIcon } from './icons';
import { errorMessage } from './profile-core';
import { UserRow } from './user-row';
import { useUserSearch } from './use-profiles';

/**
 * People search (web `Search` / `useSearch`): debounced prefix search on username and display name.
 * Communities are not searchable: the server has no community search endpoint.
 */
export function SearchScreen() {
  const insets = useSafeAreaInsets();
  const [text, setText] = useState('');
  const search = useUserSearch(text);
  const renderItem = useCallback<ListRenderItem<PublicUser>>(({ item }) => <UserRow user={item} />, []);
  const results = search.query ? search.data ?? [] : [];
  const loading = Boolean(search.query) && (search.pending || search.isFetching);

  let empty;
  if (!search.query) empty = <EmptyState title="Find people" message="Search by name or @username." />;
  else if (search.isError && !search.data) empty = <EmptyState title="Search failed" message={errorMessage(search.error)} onRetry={() => search.refetch()} />;
  else if (!loading) empty = <EmptyState title="No people found" message={`Nobody matches "${search.query}". Usernames match from the start.`} />;
  else empty = null;

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top }]}>
    <View style={styles.bar}>
      <View style={styles.field}>
        <SearchIcon color={colors.ink3} width={18} height={18} />
        <TextInput
          value={text}
          onChangeText={setText}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          placeholder="Search people"
          placeholderTextColor={colors.ink3}
          selectionColor={colors.brand2}
          accessibilityLabel="Search people"
          style={styles.input}
          maxLength={50}
        />
        {loading ? <ActivityIndicator size="small" color={colors.ink3} /> : text ? <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} onPress={() => setText('')}><CloseIcon color={colors.ink3} width={18} height={18} /></Pressable> : null}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Close search" hitSlop={8} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
        <Text style={styles.cancel}>Cancel</Text>
      </Pressable>
    </View>
    <FlatList
      data={results}
      keyExtractor={(user) => user.id}
      renderItem={renderItem}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ flexGrow: 1, paddingBottom: insets.bottom + 24 }}
      ListEmptyComponent={empty}
    />
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  field: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 42, borderRadius: 999, paddingHorizontal: 14, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line },
  input: { flex: 1, color: colors.ink, fontSize: 15, paddingVertical: 0 },
  cancel: { color: colors.ink2, fontSize: 15, fontWeight: '600' },
});
