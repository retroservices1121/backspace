import type { MarketConversation } from '@backspace/api-client';
import { Image } from 'expo-image';
import { type Href, router } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/constants/theme';
import type { GateProduct } from '@/lib/gate';
import { useMarketConversations } from './use-gate-catalog';

type Props = {
  /** Only posts about this market (market detail); all market conversations otherwise (Markets tab). */
  marketId?: string;
  /** Gate product of `marketId`, so the server looks it up in the right catalog. */
  product?: GateProduct;
  /** Inset for the horizontal list so cards line up with the screen's content padding. */
  inset?: number;
};

/**
 * "Market conversations" (web `Market/MarketConversationCarousel.tsx`): recent posts about live Gate
 * markets as a horizontal carousel. Each card opens the post; its footer opens the market. The empty
 * state invites a take, which opens the composer with the market attached when there is one.
 */
export function MarketConversations({ marketId, product, inset = 0 }: Props) {
  const query = useMarketConversations(marketId, product);
  const posts = query.data ?? [];
  const compose: Href = marketId ? { pathname: '/compose', params: { market: marketId } } : '/compose';

  let body;
  if (query.isPending) body = <View style={styles.status}><ActivityIndicator color={colors.brand2} /></View>;
  else if (query.isError) body = <Text style={[styles.unavailable, { marginHorizontal: inset }]}>Market conversations are temporarily unavailable.</Text>;
  else if (!posts.length) body = <View style={[styles.empty, { marginHorizontal: inset }]}>
    <Text style={styles.emptyTitle}>The first market take could be yours.</Text>
    <Text style={styles.emptyCopy}>{marketId ? 'Post about this market and the conversation will appear here.' : 'Post about a live market and relevant conversations will appear here.'}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Post a take" onPress={() => router.push(compose)} style={({ pressed }) => [styles.cta, pressed && styles.pressed]}><Text style={styles.ctaText}>Post a take</Text></Pressable>
  </View>;
  else body = <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={[styles.row, { paddingHorizontal: inset }]}>
    {posts.map((post) => <ConversationCard key={post.uuid} post={post} showMarket={!marketId} />)}
  </ScrollView>;

  return <View style={styles.root}>
    <View style={[styles.head, { paddingHorizontal: inset }]}>
      <View style={styles.headCopy}>
        <Text accessibilityRole="header" style={styles.title}>Market conversations</Text>
        <Text style={styles.sub}>{marketId ? 'What Backspace is saying about this market' : 'What Backspace is saying right now'}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Join the conversation" hitSlop={8} onPress={() => router.push(compose)}><Text style={styles.join}>Join</Text></Pressable>
    </View>
    {body}
  </View>;
}

function ConversationCard({ post, showMarket }: { post: MarketConversation; showMarket: boolean }) {
  const name = post.author.name || post.author.username;
  return <View style={styles.card}>
    <Pressable accessibilityRole="button" accessibilityLabel={`Post by ${name}: ${post.text}`} onPress={() => router.push({ pathname: '/post/[uuid]', params: { uuid: post.uuid } })} style={({ pressed }) => pressed && styles.pressed}>
      <View style={styles.author}>
        <View style={styles.initial}><Text style={styles.initialText}>{name.slice(0, 1).toUpperCase()}</Text></View>
        <View style={styles.authorCopy}>
          <Text style={styles.name} numberOfLines={1}>{name}</Text>
          <Text style={styles.handle} numberOfLines={1}>@{post.author.username}</Text>
        </View>
      </View>
      <Text style={styles.text} numberOfLines={3}>{post.text}</Text>
    </Pressable>
    {showMarket && post.marketId ? <Pressable accessibilityRole="button" accessibilityLabel={`Open market: ${post.market?.question ?? 'live market'}`} onPress={() => router.push({ pathname: '/market/[id]', params: { id: post.marketId ?? '' } })} style={({ pressed }) => [styles.market, pressed && styles.pressed]}>
      {post.market?.imageUrl ? <Image source={{ uri: post.market.imageUrl }} style={styles.marketThumb} contentFit="cover" /> : null}
      <Text style={styles.marketText} numberOfLines={1}>{post.market?.question || 'View live market'}</Text>
    </Pressable> : <Text style={styles.engagement}>{post.engagement.likes} likes · {post.engagement.comments} replies</Text>}
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: 10 },
  head: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  headCopy: { flex: 1 },
  title: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  sub: { color: colors.ink3, fontSize: 12, marginTop: 2 },
  join: { color: colors.brand2, fontSize: 12, fontWeight: '700' },
  status: { paddingVertical: 24 },
  unavailable: { color: colors.ink2, fontSize: 13, padding: 16, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  empty: { padding: 16, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.brand2, backgroundColor: colors.brandSoft, gap: 6 },
  emptyTitle: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  emptyCopy: { color: colors.ink2, fontSize: 13, lineHeight: 18 },
  cta: { alignSelf: 'flex-start', marginTop: 6, borderRadius: 999, backgroundColor: colors.brand, paddingHorizontal: 16, paddingVertical: 8 },
  ctaText: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  row: { gap: 10 },
  card: { width: 280, padding: 14, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, justifyContent: 'space-between' },
  pressed: { opacity: 0.75 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  initial: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  initialText: { color: colors.brand2, fontSize: 12, fontWeight: '800' },
  authorCopy: { flex: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 13.5, fontWeight: '700' },
  handle: { color: colors.ink3, fontSize: 12 },
  text: { color: colors.ink2, fontSize: 13.5, lineHeight: 19, marginTop: 10 },
  market: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  marketThumb: { width: 22, height: 22, borderRadius: 6 },
  marketText: { flex: 1, color: colors.brand2, fontSize: 12, fontWeight: '600' },
  engagement: { color: colors.ink3, fontSize: 12, marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
});
