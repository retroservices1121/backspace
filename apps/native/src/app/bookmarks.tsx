import { getBookmarks } from '@backspace/api-client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackHeader } from '@/components/back-header';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { PostList } from '@/features/posts/post-list';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';

/** Your bookmarked posts, newest bookmark first (web `/bookmarks`, GET /users/me/bookmarks?limit=50). */
export default function BookmarksScreen() {
  const insets = useSafeAreaInsets();
  const bookmarks = useQuery({ queryKey: queryKeys.bookmarks, queryFn: () => getBookmarks(apiClient, 50) });
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try { await bookmarks.refetch(); } finally { setRefreshing(false); }
  }

  let empty;
  if (bookmarks.isPending) empty = <LoadingState label="Loading bookmarks" />;
  else if (bookmarks.isError) empty = <EmptyState title="Couldn’t load bookmarks" message={bookmarks.error instanceof Error ? bookmarks.error.message : 'Something went wrong.'} onRetry={() => bookmarks.refetch()} />;
  else empty = <EmptyState title="No bookmarks yet" message="Tap the bookmark on any post to save it here." />;

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <BackHeader title="Bookmarks" />
    <PostList posts={bookmarks.data ?? []} refreshing={refreshing} onRefresh={refresh} empty={empty} bottomPadding={insets.bottom + 24} />
  </View>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.canvas } });
