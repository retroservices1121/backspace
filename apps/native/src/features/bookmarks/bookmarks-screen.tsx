import { useQuery } from '@tanstack/react-query';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { SettingsHeader } from '@/features/settings/settings-ui';
import { apiClient } from '@/lib/api/client';

type SavedPost = {
  uuid: string;
  author: { username: string; name: string } | null;
  title?: string | null;
  text: string;
};

export function BookmarksScreen() {
  const { top, bottom } = useSafeAreaInsets();
  const posts = useQuery({
    queryKey: ['bookmarks'],
    queryFn: () => apiClient.request<SavedPost[]>('/users/me/bookmarks?limit=50'),
  });

  return <View style={[styles.screen, { paddingTop: top }]}>
    <SettingsHeader title="Bookmarks" />
    {posts.isPending ? <LoadingState label="Loading bookmarks" /> :
      posts.isError && !posts.data ? <EmptyState title="Could not load bookmarks" message="Check your connection and try again." onRetry={() => void posts.refetch()} /> :
      <FlatList
        contentContainerStyle={{ flexGrow: 1, paddingBottom: bottom + 16 }}
        data={posts.data}
        keyExtractor={post => post.uuid}
        refreshing={posts.isRefetching}
        onRefresh={() => void posts.refetch()}
        ListHeaderComponent={posts.isRefetchError ? <Text accessibilityRole="alert" style={styles.error}>Could not refresh bookmarks. Pull down to retry.</Text> : null}
        ListEmptyComponent={<EmptyState title="No bookmarks yet" message="Posts you bookmark will appear here." />}
        renderItem={({ item }) => <View style={styles.post}>
          {item.author && <Text style={styles.author}>{item.author.name}  @{item.author.username}</Text>}
          {!!item.title && <Text style={styles.title}>{item.title}</Text>}
          {!!item.text && <Text selectable style={styles.text}>{item.text}</Text>}
          {!item.title && !item.text && <Text style={styles.text}>Media preview unavailable</Text>}
        </View>}
      />}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  post: { padding: 16, gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  author: { fontSize: 14, color: colors.brand2, fontWeight: '600' },
  title: { fontSize: 17, color: colors.ink, fontWeight: '700' },
  text: { fontSize: 16, lineHeight: 23, color: colors.ink },
  error: { color: colors.pink2, padding: 16 },
});
