import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { sortMarkets } from '@/lib/gate';
import { MarketCard } from './market-card';
import { useGateCatalog } from './use-gate-catalog';

/** Rows web's feed Markets tab shows (`/api/markets` default: 50, soonest closing first). */
const FEED_MARKETS = 50;

/** Home feed "Markets" tab (web `Feed.tsx` + `CatalogMarketCard`): live Gate market cards inline in the feed. */
export function FeedMarkets({ bottomPadding }: { bottomPadding: number }) {
  const catalog = useGateCatalog();
  const markets = useMemo(() => sortMarkets(catalog.data ?? [], 'closing').slice(0, FEED_MARKETS), [catalog.data]);
  const [refreshing, setRefreshing] = useState(false);

  async function refresh() {
    setRefreshing(true);
    try { await catalog.refetch(); } finally { setRefreshing(false); }
  }

  let empty;
  if (catalog.isPending) empty = <LoadingState label="Loading Gate markets" />;
  else if (catalog.isError) empty = <EmptyState title="Markets are unavailable" message="We couldn't reach Gate's live catalog." onRetry={() => catalog.refetch()} />;
  else empty = <EmptyState title="No live markets" message="Check back soon for new markets." />;

  return <FlatList
    data={markets}
    keyExtractor={(item) => item.id}
    renderItem={({ item }) => <MarketCard market={item} />}
    ItemSeparatorComponent={() => <View style={styles.gap} />}
    ListEmptyComponent={empty}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.brand2} colors={[colors.brand2]} progressBackgroundColor={colors.surface} />}
    contentContainerStyle={[styles.content, { paddingBottom: bottomPadding }]}
    scrollIndicatorInsets={{ bottom: bottomPadding }}
  />;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: 16 },
  gap: { height: 12 },
});
