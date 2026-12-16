import type { FeedFilter } from '@backspace/api-client';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTopBar } from '@/components/app-top-bar';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { useTabBarHeight } from '@/hooks/use-tab-bar-height';
import { FeedMarkets } from '@/features/markets/feed-markets';
import { TrendingStrip } from '@/features/markets/trending-strip';
import { FEATURE_MARKETS } from '@/lib/flags';
import { PostList } from './post-list';
import { useFeed } from './use-feed';

type Tab = { key: FeedFilter; label: string } | { key: 'markets'; label: string };

/** Home sub-tabs (web `feedSlice` FilterOptions). No Tokens tab; Markets only with the markets flag. */
const TABS: Tab[] = [
  { key: 'accuracy', label: 'For you' },
  { key: 'discover', label: 'Discover' },
  { key: 'following', label: 'Following' },
  { key: 'community', label: 'Communities' },
  ...(FEATURE_MARKETS ? [{ key: 'markets', label: 'Markets' } as const] : []),
];

const EMPTY_COPY: Record<FeedFilter, { title: string; message: string }> = {
  accuracy: { title: 'Nothing here yet', message: 'Fresh posts from the last week show up here. Check Discover, or share a take of your own.' },
  discover: { title: 'Nothing here yet', message: 'Public posts from across Backspace show up here.' },
  following: { title: 'No posts from people you follow', message: 'Follow people to see their posts here.' },
  community: { title: 'No community posts', message: 'Posts from communities you’ve joined show up here.' },
  recent: { title: 'Nothing here yet', message: 'New posts show up here.' },
};

export function HomeFeedScreen() {
  const insets = useSafeAreaInsets();
  const { height: tabBarHeight } = useTabBarHeight();
  const [filter, setFilter] = useState<FeedFilter>('accuracy');
  // The Markets tab shows Gate market cards inline (web Feed.tsx), not a post feed.
  const [marketsTab, setMarketsTab] = useState(false);
  const feed = useFeed(filter);
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try { await feed.refetch(); } finally { setRefreshing(false); }
  }

  function select(tab: Tab) {
    if (tab.key === 'markets') { setMarketsTab(true); return; }
    setMarketsTab(false);
    setFilter(tab.key);
  }

  const copy = EMPTY_COPY[filter];
  let empty;
  if (feed.isPending) empty = <LoadingState label="Loading posts" />;
  else if (feed.isError) empty = <EmptyState title="Couldn’t load posts" message={feed.error instanceof Error ? feed.error.message : 'Something went wrong.'} onRetry={() => feed.refetch()} />;
  else empty = <EmptyState title={copy.title} message={copy.message} />;

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <AppTopBar />
    <View style={styles.tabsWrap}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs} accessibilityRole="tablist">
        {TABS.map((tab) => {
          const active = tab.key === 'markets' ? marketsTab : !marketsTab && tab.key === filter;
          return <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected: active }} onPress={() => select(tab)} style={styles.tab}>
            <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
            <View style={[styles.underline, active && styles.underlineActive]} />
          </Pressable>;
        })}
      </ScrollView>
    </View>
    {FEATURE_MARKETS && marketsTab ? <FeedMarkets bottomPadding={tabBarHeight + 16} /> : <PostList
      key={filter}
      posts={feed.posts}
      refreshing={refreshing}
      onRefresh={refresh}
      // isFetching also covers refetches: fetchNextPage would cancel an in-flight refresh.
      onEndReached={() => { if (feed.hasNextPage && !feed.isFetching) feed.fetchNextPage(); }}
      loadingMore={feed.isFetchingNextPage}
      empty={empty}
      bottomPadding={tabBarHeight + 16}
      // Web shows the trending-markets strip above every post feed (not on the Markets tab).
      header={FEATURE_MARKETS ? <TrendingStrip /> : undefined}
    />}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  tabsWrap: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  tabs: { paddingHorizontal: 8 },
  tab: { paddingHorizontal: 12, paddingTop: 10, alignItems: 'center' },
  tabText: { color: colors.ink3, fontSize: 14, fontWeight: '600', paddingBottom: 10 },
  tabTextActive: { color: colors.ink, fontWeight: '700' },
  underline: { height: 3, width: '70%', borderRadius: 2, backgroundColor: 'transparent' },
  underlineActive: { backgroundColor: colors.brand2 },
});
