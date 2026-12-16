import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/constants/theme';
import { cents, leadingOutcome, type Market, sortMarkets } from '@/lib/gate';
import { marketRoute } from './market-card';
import { useGateCatalog } from './use-gate-catalog';

const COUNT = 6;

/**
 * Trending markets carousel at the top of the post feeds (web `Shell/MobileTrendingStrip.tsx`). Hidden
 * while loading or when Gate has no live markets, so the feed never shows an empty band.
 */
export function TrendingStrip() {
  const catalog = useGateCatalog();
  const markets = useMemo(() => sortMarkets(catalog.data ?? [], 'trending').slice(0, COUNT), [catalog.data]);
  if (!markets.length) return null;
  return <View style={styles.root}>
    <View style={styles.head}><View style={styles.dot} /><Text style={styles.label}>TRENDING NOW</Text></View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
      {markets.map((market) => <TrendingCard key={market.id} market={market} />)}
    </ScrollView>
  </View>;
}

function TrendingCard({ market }: { market: Market }) {
  const leader = leadingOutcome(market);
  const closes = market.closesAt ? market.closesAt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : null;
  return <Pressable accessibilityRole="button" accessibilityLabel={`${market.question}, ${leader.label} ${cents(leader.price)}. Open market`} onPress={() => router.push(marketRoute(market))} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
    <View style={styles.cardTop}>
      <View style={styles.thumb}>{market.imageUrl ? <Image source={{ uri: market.imageUrl }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}</View>
      <Text style={styles.category} numberOfLines={1}>{market.category}</Text>
    </View>
    <Text style={styles.question} numberOfLines={3}>{market.question}</Text>
    <View style={styles.foot}>
      <Text style={styles.price}>{cents(leader.price)} <Text style={styles.outcome}>{leader.label}</Text></Text>
      {closes ? <Text style={styles.closes}>{closes}</Text> : null}
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  root: { paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  head: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 16, paddingBottom: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.green2 },
  label: { color: colors.ink3, fontSize: 10.5, fontWeight: '700', letterSpacing: 1.6 },
  row: { gap: 10, paddingHorizontal: 16 },
  card: { width: 220, minHeight: 132, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  pressed: { borderColor: colors.brand2 },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  thumb: { width: 26, height: 26, borderRadius: 7, overflow: 'hidden', backgroundColor: colors.brandSoft },
  category: { flex: 1, color: colors.brand2, fontSize: 9.5, fontWeight: '800', textTransform: 'uppercase', letterSpacing: 0.6 },
  question: { color: colors.ink, fontSize: 13.5, lineHeight: 18, fontWeight: '700', marginTop: 8 },
  foot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto', paddingTop: 8 },
  price: { color: colors.green2, fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] },
  outcome: { color: colors.ink3, fontSize: 11, fontWeight: '600' },
  closes: { color: colors.ink3, fontSize: 11 },
});
