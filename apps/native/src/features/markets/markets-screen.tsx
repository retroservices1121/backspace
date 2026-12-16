import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandHeader } from '@/components/brand-header';
import { SearchIcon } from '@/components/icons';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { type EventGroup, GATE_PRODUCTS, type GateProduct, groupMarkets, leadMarket, MARKET_SORTS, type MarketSort, sortGroups } from '@/lib/gate';
import { EventCard, MarketCard, marketRoute } from './market-card';
import { MarketConversations } from './market-conversations';
import { useGateCatalog } from './use-gate-catalog';

const TRENDING_COUNT = 6;

/**
 * Gate catalog (web `pages/markets.tsx`): product tabs, market conversations, a trending row (top 24h
 * volume, tappable), search and a sort selector (Trending / High volume / Low volume / Soonest closing).
 */
export function MarketsScreen() {
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [product, setProduct] = useState<GateProduct>('prediction');
  const [sort, setSort] = useState<MarketSort>('trending');
  const marketQuery = useGateCatalog(product);
  const all = useMemo(() => groupMarkets(marketQuery.data ?? []), [marketQuery.data]);
  const trending = useMemo(() => sortGroups(all, 'trending').slice(0, TRENDING_COUNT), [all]);
  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle ? all.filter((group) => group.markets.some((market) => `${market.question} ${market.eventTitle ?? ''} ${market.category}`.toLowerCase().includes(needle))) : all;
    return sortGroups(filtered, sort);
  }, [all, query, sort]);

  if (marketQuery.isLoading) return <View style={[styles.screen, { paddingTop: insets.top }]}><BrandHeader section="Markets" /><ProductTabs product={product} setProduct={setProduct} /><LoadingState label="Loading Gate markets" /></View>;
  if (marketQuery.isError) return <View style={[styles.screen, { paddingTop: insets.top }]}><BrandHeader section="Markets" /><ProductTabs product={product} setProduct={setProduct} /><EmptyState title="Markets are unavailable" message="We couldn't reach Gate's live catalog." onRetry={() => marketQuery.refetch()} /></View>;
  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <BrandHeader section="Markets" />
    <FlatList
      data={groups}
      keyExtractor={(item) => item.id}
      contentContainerStyle={styles.content}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={marketQuery.isRefetching} onRefresh={() => marketQuery.refetch()} tintColor={colors.brand2} />}
      ListHeaderComponent={<><ProductTabs product={product} setProduct={setProduct} inline /><Header query={query} setQuery={setQuery} trending={query ? [] : trending} count={groups.length} sort={sort} setSort={setSort} /></>}
      renderItem={({ item }) => item.markets.length > 1 ? <EventCard event={item} /> : <MarketCard market={item.markets[0]} />}
      ItemSeparatorComponent={() => <View style={styles.gap} />}
      ListEmptyComponent={<EmptyState title="No live markets found" message="Try a different search." />}
    />
  </View>;
}

function ProductTabs({ product, setProduct, inline }: { product: GateProduct; setProduct: (value: GateProduct) => void; inline?: boolean }) {
  return <View style={[styles.tabs, !inline && styles.tabsStandalone]} accessibilityRole="tablist">
    {GATE_PRODUCTS.map((item) => {
      const active = item.key === product;
      return <Pressable key={item.key} accessibilityRole="tab" accessibilityState={{ selected: active }} onPress={() => setProduct(item.key)} style={[styles.tab, active && styles.tabActive]}><Text style={[styles.tabText, active && styles.tabTextActive]}>{item.label}</Text></Pressable>;
    })}
  </View>;
}

type HeaderProps = { query: string; setQuery: (value: string) => void; trending: EventGroup[]; count: number; sort: MarketSort; setSort: (sort: MarketSort) => void };

function Header({ query, setQuery, trending, count, sort, setSort }: HeaderProps) {
  const activeSort = MARKET_SORTS.find((item) => item.key === sort);
  return <View>
    <LinearGradient colors={['rgba(88,34,251,0.28)', colors.surface, colors.surface]} style={styles.hero}>
      <View style={styles.live}><View style={styles.dot} /><Text style={styles.liveText}>LIVE GATE MARKETS</Text></View>
      <Text style={styles.heroTitle}>Trade what happens next.</Text>
      <Text style={styles.heroCopy}>Follow live probabilities, market depth, and the conversations around every outcome.</Text>
    </LinearGradient>
    <View style={styles.conversations}><MarketConversations /></View>
    {trending.length ? <>
      <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Trending now</Text><Text style={styles.sectionMeta}>BY 24H VOLUME</Text></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.trending}>
        {trending.map((event) => <Pressable key={event.id} accessibilityRole="button" accessibilityLabel={`${event.title}. Open market`} onPress={() => router.push(marketRoute(leadMarket(event)))} style={({ pressed }) => [styles.trendingCard, pressed && styles.trendingPressed]}>
          <Text style={styles.trendingCategory}>{event.category}</Text>
          <Text style={styles.trendingTitle} numberOfLines={3}>{event.title}</Text>
          <Text style={styles.trendingCount}>{event.markets.length} live {event.markets.length === 1 ? 'market' : 'markets'}</Text>
        </Pressable>)}
      </ScrollView>
    </> : null}
    <View style={styles.search}><SearchIcon width={19} height={19} color={colors.ink3} /><TextInput accessibilityLabel="Search markets and events" value={query} onChangeText={setQuery} placeholder="Search markets and events" placeholderTextColor={colors.ink3} style={styles.input} returnKeyType="search" autoCorrect={false} /></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.sorts} accessibilityRole="radiogroup" accessibilityLabel="Sort markets">
      {MARKET_SORTS.map((item) => {
        const active = item.key === sort;
        return <Pressable key={item.key} accessibilityRole="radio" accessibilityState={{ checked: active }} accessibilityHint={item.sub} onPress={() => setSort(item.key)} style={[styles.sort, active && styles.sortActive]}>
          <Text style={[styles.sortText, active && styles.sortTextActive]}>{item.label}</Text>
        </Pressable>;
      })}
    </ScrollView>
    <View style={styles.sectionRow}><Text style={styles.sectionTitle}>{query ? 'Search results' : activeSort?.label ?? 'All events'}</Text><Text style={styles.sectionMeta}>{count} LIVE</Text></View>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: 16, paddingBottom: 120 },
  hero: { borderWidth: 1, borderColor: colors.line, borderRadius: 20, padding: 20, overflow: 'hidden' },
  live: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: colors.brandSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, marginBottom: 18 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: colors.green2 },
  liveText: { color: colors.brand2, fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  heroTitle: { color: colors.ink, fontSize: 30, lineHeight: 33, fontWeight: '800', letterSpacing: -1.1 },
  heroCopy: { color: colors.ink2, fontSize: 14, lineHeight: 21, marginTop: 10 },
  conversations: { marginTop: 22 },
  sectionRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 22, marginBottom: 11 },
  sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  sectionMeta: { color: colors.ink3, fontSize: 10, fontWeight: '700', letterSpacing: 0.6 },
  trending: { gap: 10, paddingRight: 8 },
  trendingCard: { width: 210, minHeight: 126, backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14 },
  trendingPressed: { borderColor: colors.brand2 },
  trendingCategory: { color: colors.brand2, fontSize: 9, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  trendingTitle: { color: colors.ink, fontSize: 14, lineHeight: 19, fontWeight: '700', marginTop: 8 },
  trendingCount: { color: colors.ink3, fontSize: 11, marginTop: 'auto', paddingTop: 9 },
  search: { height: 48, flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.lineStrong, borderRadius: 14, paddingHorizontal: 14 },
  input: { flex: 1, color: colors.ink, fontSize: 15, paddingVertical: 0 },
  sorts: { gap: 8, paddingTop: 12, paddingRight: 8 },
  sort: { borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 13, paddingVertical: 7 },
  sortActive: { borderColor: colors.brand2, backgroundColor: colors.brandSoft },
  sortText: { color: colors.ink2, fontSize: 12.5, fontWeight: '700' },
  sortTextActive: { color: colors.brand2 },
  gap: { height: 12 },
  tabs: { flexDirection: 'row', alignSelf: 'flex-start', gap: 4, padding: 3, marginBottom: 14, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  tabsStandalone: { marginTop: 12, marginHorizontal: 16 },
  tab: { paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  tabActive: { backgroundColor: colors.brandSoft },
  tabText: { color: colors.ink2, fontSize: 13, fontWeight: '700' },
  tabTextActive: { color: colors.brand2 },
});
