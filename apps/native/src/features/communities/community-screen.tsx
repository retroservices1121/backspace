import type { Channel, Community, MediaRow, TrendingCommunity } from '@backspace/api-client';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronRightIcon } from '@/components/icons';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { CommunityAvatar } from './avatars';
import { adminRole, canEditRoom, channelAccess, formatMemberCount, ownsCommunity, sortChannels } from './community-core';
import { HashIcon, LockIcon } from './icons';
import { StackHeader } from './stack-header';
import { memberCountOf, resolveMedia, useCommunity, useJoinCommunity, useLeaveCommunity } from './use-communities';

export function CommunityScreen({ uuid }: { uuid: string }) {
  const insets = useSafeAreaInsets();
  const state = useCommunity(uuid);
  const { community, preview } = state;
  const display = community ?? preview;

  let body;
  if (!display && state.isLoading) body = <LoadingState label="Loading community" />;
  else if (!display && state.isError) body = <EmptyState title="Community unavailable" message={state.error instanceof Error ? state.error.message : 'Something went wrong.'} onRetry={() => { state.refetch().catch(() => undefined); }} />;
  else if (!display) body = <EmptyState title="Community not found" message="It may be private, archived, or you may have left it." onRetry={() => { state.refetch().catch(() => undefined); }} />;
  else body = <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 32 }} refreshControl={<RefreshControl refreshing={state.isRefetching} onRefresh={() => { state.refetch().catch(() => undefined); }} tintColor={colors.brand2} />}>
    <Banner media={community ? community.banner : preview?.banner} />
    <View style={styles.identity}>
      <View style={styles.avatarRing}><CommunityAvatar name={display.name} media={display.avatar} size={72} /></View>
      <Text style={styles.name}>{display.name}</Text>
      <Text style={styles.meta}>{formatMemberCount(memberCountOf(display))}</Text>
      {display.description ? <Text style={styles.description}>{display.description}</Text> : null}
      <MembershipButton community={community} preview={preview} isMember={state.isMember} isBlocked={state.isBlocked} owner={community ? ownsCommunity(community, state.me) : false} />
    </View>
    {community && state.isBlocked ? <Text style={styles.hint}>Rooms and members are hidden while you are blocked.</Text> : community ? <>
      <Rooms community={community} role={state.role} />
      <Pressable onPress={() => router.push({ pathname: '/community/[uuid]/members', params: { uuid } })} style={({ pressed }) => [styles.row, styles.membersRow, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Members, ${formatMemberCount(memberCountOf(community))}`}>
        <Text style={styles.rowText}>Members</Text>
        <Text style={styles.rowMeta}>{memberCountOf(community)}</Text>
        <ChevronRightIcon color={colors.ink3} width={20} height={20} />
      </Pressable>
    </> : <Text style={styles.hint}>Join to see this community&apos;s rooms and members.</Text>}
  </ScrollView>;

  const settings = community && adminRole(community, state.me) ? (
    <Pressable accessibilityRole="button" accessibilityLabel="Community settings" hitSlop={10}
      onPress={() => router.push({ pathname: '/community/[uuid]/settings', params: { uuid } })}>
      <Text style={styles.settings}>Settings</Text>
    </Pressable>
  ) : null;
  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <StackHeader title={display?.name ?? 'Community'} right={settings} />
    {body}
  </View>;
}

function Banner({ media }: { media?: MediaRow | null }) {
  const uri = resolveMedia(media);
  if (uri) return <Image source={{ uri }} style={styles.banner} contentFit="cover" accessibilityIgnoresInvertColors />;
  return <LinearGradient colors={['rgba(88,34,251,0.55)', 'rgba(123,76,255,0.18)', colors.canvas]} style={styles.banner} />;
}

function MembershipButton({ community, preview, isMember, isBlocked, owner }: { community?: Community; preview?: TrendingCommunity; isMember: boolean; isBlocked: boolean; owner: boolean }) {
  const join = useJoinCommunity();
  const leave = useLeaveCommunity();
  if (owner) return <Text style={styles.ownerNote}>You own this community</Text>;
  // A ban is a membership row; leaving would lift it, so the server refuses and we offer nothing.
  if (isBlocked) return <Text style={styles.blockedNote}>You have been blocked from this community</Text>;
  if (isMember && community) {
    const confirmLeave = () => Alert.alert(`Leave ${community.name}?`, 'You can join again later if the community allows it.', [
      { text: 'Cancel', style: 'cancel' },
      // Optimistic: the community leaves "My communities" at once, so go back now; the hook alerts on failure.
      { text: 'Leave', style: 'destructive', onPress: () => { leave.mutate(community); router.replace('/(tabs)/communities'); } },
    ]);
    return <Pressable onPress={confirmLeave} disabled={leave.isPending} style={[styles.secondary, leave.isPending && styles.disabled]} accessibilityRole="button" accessibilityLabel={`Leave ${community.name}`}>
      {leave.isPending ? <ActivityIndicator color={colors.ink2} /> : <Text style={styles.secondaryText}>Leave</Text>}
    </Pressable>;
  }
  const target = preview ?? (community ? { id: community.id, uuid: community.uuid, name: community.name, description: community.description, avatar: community.avatar, memberCount: memberCountOf(community) } : undefined);
  if (!target) return null;
  return <Pressable onPress={() => join.mutate(target)} disabled={join.isPending} style={[styles.primary, join.isPending && styles.disabled]} accessibilityRole="button" accessibilityLabel={`Join ${target.name}`}>
    {join.isPending ? <ActivityIndicator color={colors.ink} /> : <Text style={styles.primaryText}>Join</Text>}
  </Pressable>;
}

function Rooms({ community, role }: { community: Community; role: string }) {
  const rooms = sortChannels<Channel>(community.channels, community.channelOrder, role);
  return <View style={styles.section}>
    <Text style={styles.sectionTitle} accessibilityRole="header">Rooms</Text>
    {rooms.length === 0 ? <Text style={styles.hint}>{community.optimistic ? 'Loading rooms…' : 'No rooms yet.'}</Text> : rooms.map((room) => {
      const locked = !channelAccess(room, role).canRead;
      return <View key={room.uuid} style={styles.row}>
        <Pressable onPress={() => router.push({ pathname: '/community/[uuid]/channel/[channelUuid]', params: { uuid: community.uuid, channelUuid: room.uuid } })} style={({ pressed }) => [styles.roomLink, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${room.name}${locked ? ', locked' : ''}`}>
          {locked ? <LockIcon color={colors.ink3} width={18} height={18} /> : <HashIcon color={colors.brand2} width={18} height={18} />}
          <View style={styles.roomCopy}>
            <Text style={[styles.rowText, locked && styles.lockedText]} numberOfLines={1}>{room.name}</Text>
            {room.description ? <Text style={styles.roomDescription} numberOfLines={1}>{room.description}</Text> : null}
          </View>
          <ChevronRightIcon color={colors.ink3} width={20} height={20} />
        </Pressable>
        {canEditRoom(role, room.hidden) && (
          <Pressable accessibilityRole="button" accessibilityLabel={`Edit #${room.name}`}
            onPress={() => router.push({ pathname: '/community/[uuid]/settings', params: { uuid: community.uuid, room: room.uuid } })}>
            <Text style={styles.settings}>Edit</Text>
          </Pressable>
        )}
      </View>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  settings: { color: colors.brand2, fontWeight: '700', padding: 8 },
  banner: { height: 120, width: '100%' },
  identity: { alignItems: 'center', paddingHorizontal: 20, marginTop: -40 },
  avatarRing: { padding: 4, borderRadius: 26, backgroundColor: colors.canvas },
  name: { color: colors.ink, fontSize: 24, fontWeight: '800', letterSpacing: -0.6, marginTop: 10, textAlign: 'center' },
  meta: { color: colors.ink3, fontSize: 13, marginTop: 4 },
  description: { color: colors.ink2, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 10, maxWidth: 420 },
  blockedNote: { color: colors.ink3, fontSize: 12, fontWeight: '700', marginTop: 14, textAlign: 'center' },
  ownerNote: { color: colors.brand2, fontSize: 12, fontWeight: '700', marginTop: 14 },
  primary: { marginTop: 16, minWidth: 120, height: 42, borderRadius: 999, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  primaryText: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  secondary: { marginTop: 16, minWidth: 120, height: 42, borderRadius: 999, borderWidth: 1, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  secondaryText: { color: colors.ink2, fontSize: 15, fontWeight: '700' },
  disabled: { opacity: 0.6 },
  section: { marginTop: 26, paddingHorizontal: 16, gap: 8 },
  sectionTitle: { color: colors.ink, fontSize: 16, fontWeight: '800', marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 10 },
  membersRow: { marginHorizontal: 16, marginTop: 18 },
  pressed: { backgroundColor: colors.surfaceRaised },
  roomLink: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  roomCopy: { flex: 1, minWidth: 0 },
  rowText: { flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700' },
  rowMeta: { color: colors.ink3, fontSize: 13, fontWeight: '700' },
  lockedText: { color: colors.ink3 },
  roomDescription: { color: colors.ink3, fontSize: 12, marginTop: 2 },
  hint: { color: colors.ink3, fontSize: 13, textAlign: 'center', marginTop: 22, paddingHorizontal: 24 },
});
