import type { Post } from '@backspace/api-client';
import { type ReactElement, useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, View, type ViewToken } from 'react-native';
import { colors } from '@/constants/theme';
import { PostCard } from './post-card';
import { useRecordView } from './use-record-view';

type Props = {
  posts: Post[];
  refreshing: boolean;
  onRefresh: () => void;
  onEndReached?: () => void;
  loadingMore?: boolean;
  /** Shown when `posts` is empty. */
  empty: ReactElement;
  header?: ReactElement;
  bottomPadding: number;
};

const VIEWABILITY = { itemVisiblePercentThreshold: 50, minimumViewTime: 600 };

/**
 * Post feed list: pull-to-refresh, infinite scroll and view tracking. A post counts as viewed once at
 * least half of it has been on screen for 0.6 s (web counts every render of a feed card).
 */
export function PostList({ posts, refreshing, onRefresh, onEndReached, loadingMore, empty, header, bottomPadding }: Props) {
  const recordView = useRecordView();
  // FlatList requires a callback that never changes; `recordView` is stable (it only closes over the query client).
  const [onViewable] = useState(() => ({ viewableItems }: { viewableItems: ViewToken<Post>[] }) => {
    for (const token of viewableItems) if (token.isViewable && token.item) recordView(token.item);
  });
  const renderItem = useCallback(({ item }: { item: Post }) => <PostCard post={item} />, []);

  return <FlatList
    data={posts}
    keyExtractor={(item) => item.id}
    renderItem={renderItem}
    ListHeaderComponent={header}
    ListEmptyComponent={empty}
    ListFooterComponent={loadingMore ? <View style={styles.footer}><ActivityIndicator color={colors.brand2} /></View> : null}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand2} colors={[colors.brand2]} progressBackgroundColor={colors.surface} />}
    onEndReached={onEndReached}
    onEndReachedThreshold={0.6}
    onViewableItemsChanged={onViewable}
    viewabilityConfig={VIEWABILITY}
    contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
    scrollIndicatorInsets={{ bottom: bottomPadding }}
    keyboardDismissMode="on-drag"
    removeClippedSubviews
    windowSize={11}
  />;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1 },
  footer: { paddingVertical: 20 },
});
