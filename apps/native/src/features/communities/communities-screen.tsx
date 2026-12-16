import type { Community, TrendingCommunity } from '@backspace/api-client';
import { router } from 'expo-router';
import { useMemo } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandHeader } from '@/components/brand-header';
import { ChevronRightIcon, PlusIcon } from '@/components/icons';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { useTabBarHeight } from '@/hooks/use-tab-bar-height';
import { CommunityAvatar } from './avatars';
import { discoverable, findOwnedCommunity, formatMemberCount } from './community-core';
import { memberCountOf, useJoinCommunity, useMyCommunities, useMyIdentity, useTrendingCommunities } from './use-communities';

type Row = { kind: 'mine'; community: Community } | { kind: 'discover'; community: TrendingCommunity } | { kind: 'empty' };
type Section = { key: 'mine' | 'discover'; title: string; data: Row[] };

export function CommunitiesScreen() {
  const insets = useSafeAreaInsets();
  const { height: tabBarHeight } = useTabBarHeight();
  const mine = useMyCommunities();
  const trending = useTrendingCommunities();
  const me = useMyIdentity();
  const owned = findOwnedCommunity(mine.data, me);

  const sections = useMemo<Section[]>(() => {
    const myRows: Row[] = (mine.data ?? []).map((community) => ({ kind: 'mine', community }));
    const discoverRows: Row[] = discoverable(trending.data, mine.data).map((community) => ({ kind: 'discover', community }));
    const list: Section[] = [{ key: 'mine', title: 'My communities', data: myRows.length ? myRows : [{ kind: 'empty' }] }];
    if (discoverRows.length) list.push({ key: 'discover', title: 'Discover', data: discoverRows });
    return list;
  }, [mine.data, trending.data]);

  const refreshing = (mine.isRefetching || trending.isRefetching) && !mine.isLoading;
  const refresh = () => { mine.refetch().catch(() => undefined); trending.refetch().catch(() => undefined); };

  let body;
  if (mine.isLoading) body = <LoadingState label="Loading communities" />;
  else if (mine.isError && !mine.data) body = <EmptyState title="Communities are unavailable" message={mine.error instanceof Error ? mine.error.message : 'Something went wrong.'} onRetry={refresh} />;
  else body = <SectionList
    sections={sections}
    keyExtractor={(row, index) => (row.kind === 'empty' ? `empty-${index}` : `${row.kind}-${row.community.uuid}`)}
    stickySectionHeadersEnabled={false}
    contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + 24 }]}
    scrollIndicatorInsets={{ bottom: tabBarHeight }}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.brand2} />}
    renderSectionHeader={({ section }) => <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle} accessibilityRole="header">{section.title}</Text>
      {section.key === 'mine' && !owned && mine.data?.length ? <CreateLink /> : null}
    </View>}
    renderItem={({ item }) => {
      if (item.kind === 'empty') return <NoCommunities ownsCommunity={Boolean(owned)} />;
      if (item.kind === 'mine') return <MyCommunityRow community={item.community} />;
      return <DiscoverRow community={item.community} />;
    }}
    ItemSeparatorComponent={() => <View style={styles.gap} />}
    ListFooterComponent={trending.isError ? <Text style={styles.footnote}>Suggestions are unavailable right now. Pull to refresh.</Text> : null}
  />;

  return <View style={[styles.screen, { paddingTop: insets.top }]}><BrandHeader section="Communities" />{body}</View>;
}

function CreateLink() {
  return <Pressable onPress={() => router.push('/communities/create')} hitSlop={8} style={styles.createLink} accessibilityRole="button" accessibilityLabel="Create your community">
    <PlusIcon color={colors.brand2} width={16} height={16} /><Text style={styles.createLinkText}>Create</Text>
  </Pressable>;
}

/** Empty state copy from web pages/community/index.tsx. */
function NoCommunities({ ownsCommunity }: { ownsCommunity: boolean }) {
  return <View style={styles.empty}>
    <Text style={styles.emptyTitle}>You&apos;re not in any communities yet</Text>
    <Text style={styles.emptyCopy}>Communities are where takes turn into conversation. Spin one up of your own, or join a community someone else has started.</Text>
    {ownsCommunity
      ? <Text style={styles.emptyNote}>You already own a community — open it from your memberships.</Text>
      : <Pressable onPress={() => router.push('/communities/create')} style={styles.cta} accessibilityRole="button" accessibilityLabel="Create your community">
        <PlusIcon color={colors.ink} width={18} height={18} /><Text style={styles.ctaText}>Create your community</Text>
      </Pressable>}
  </View>;
}

function MyCommunityRow({ community }: { community: Community }) {
  const count = formatMemberCount(memberCountOf(community));
  return <Pressable onPress={() => router.push({ pathname: '/community/[uuid]', params: { uuid: community.uuid } })} style={({ pressed }) => [styles.card, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${community.name}, ${count}`}>
    <CommunityAvatar name={community.name} media={community.avatar} />
    <View style={styles.cardCopy}>
      <Text style={styles.name} numberOfLines={1}>{community.name}</Text>
      <Text style={styles.meta} numberOfLines={1}>{count}</Text>
    </View>
    <ChevronRightIcon color={colors.ink3} width={20} height={20} />
  </Pressable>;
}

function DiscoverRow({ community }: { community: TrendingCommunity }) {
  const join = useJoinCommunity();
  const count = formatMemberCount(community.memberCount);
  const onJoin = () => join.mutate(community);
  return <Pressable onPress={() => router.push({ pathname: '/community/[uuid]', params: { uuid: community.uuid } })} style={({ pressed }) => [styles.card, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${community.name}, ${count}`}>
    <CommunityAvatar name={community.name} media={community.avatar} />
    <View style={styles.cardCopy}>
      <Text style={styles.name} numberOfLines={1}>{community.name}</Text>
      {community.description ? <Text style={styles.description} numberOfLines={2}>{community.description}</Text> : null}
      <Text style={styles.meta}>{count}</Text>
    </View>
    <Pressable onPress={onJoin} disabled={join.isPending} hitSlop={6} style={[styles.join, join.isPending && styles.disabled]} accessibilityRole="button" accessibilityLabel={`Join ${community.name}`}>
      {join.isPending ? <ActivityIndicator color={colors.ink} size="small" /> : <Text style={styles.joinText}>Join</Text>}
    </Pressable>
  </Pressable>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { paddingHorizontal: 16, paddingTop: 4 },
  sectionRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 20, marginBottom: 10 },
  sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  createLink: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  createLinkText: { color: colors.brand2, fontSize: 13, fontWeight: '800' },
  gap: { height: 10 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 16, padding: 12 },
  pressed: { backgroundColor: colors.surfaceRaised },
  cardCopy: { flex: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  description: { color: colors.ink2, fontSize: 13, lineHeight: 18, marginTop: 2 },
  meta: { color: colors.ink3, fontSize: 12, marginTop: 3 },
  join: { minWidth: 64, height: 34, borderRadius: 999, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  joinText: { color: colors.ink, fontSize: 13, fontWeight: '800' },
  disabled: { opacity: 0.6 },
  empty: { alignItems: 'center', paddingHorizontal: 12, paddingVertical: 28, gap: 10, borderWidth: 1, borderColor: colors.line, borderRadius: 20, backgroundColor: colors.surface },
  emptyTitle: { color: colors.ink, fontSize: 20, fontWeight: '800', textAlign: 'center', letterSpacing: -0.4 },
  emptyCopy: { color: colors.ink2, fontSize: 14, lineHeight: 20, textAlign: 'center', maxWidth: 340 },
  emptyNote: { color: colors.ink3, fontSize: 12, textAlign: 'center', marginTop: 6 },
  cta: { marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, paddingHorizontal: 20, borderRadius: 999, backgroundColor: colors.brand },
  ctaText: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  footnote: { color: colors.ink3, fontSize: 12, textAlign: 'center', marginTop: 18 },
});
