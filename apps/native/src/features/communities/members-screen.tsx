import type { Member } from '@backspace/api-client';
import { useMemo } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { UserAvatar } from './avatars';
import { formatMemberCount, permissionLabel, permissionPower } from './community-core';
import { StackHeader } from './stack-header';
import { memberCountOf, useCommunity } from './use-communities';

/** Roles worth a badge; plain members get none (web MemberList groups by role the same way). */
const BADGE_MIN = permissionPower('SUBSCRIBER');

export function MembersScreen({ uuid }: { uuid: string }) {
  const insets = useSafeAreaInsets();
  // Watch access like the channel screen: a new ban must hide the cached directory promptly.
  const state = useCommunity(uuid, true);
  const { community } = state;

  const members = useMemo(() => [...(community?.members ?? [])].sort((a, b) =>
    permissionPower(b.role) - permissionPower(a.role) || displayName(a).localeCompare(displayName(b))), [community?.members]);

  let body;
  if (!community && state.isLoading) body = <LoadingState label="Loading members" />;
  // Access could not be verified: never fall back to a cached directory (matches the channel screen).
  else if (state.isError) body = <EmptyState title="Could not verify access" message="Check your connection and try again." onRetry={() => { state.refetch().catch(() => undefined); }} />;
  else if (!community) body = <EmptyState title="Members unavailable" message="Join this community to see who's in it." onRetry={() => { state.refetch().catch(() => undefined); }} />;
  // The server hides the directory from banned members; never show a stale cached one.
  else if (state.isBlocked) body = <EmptyState title="Members unavailable" message="You have been blocked from this community." />;
  else body = <FlatList
    data={members}
    keyExtractor={(member, index) => member.user?.uuid ?? member.userId ?? String(index)}
    contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    refreshControl={<RefreshControl refreshing={state.isRefetching} onRefresh={() => { state.refetch().catch(() => undefined); }} tintColor={colors.brand2} />}
    renderItem={({ item }) => <MemberRow member={item} />}
    ListEmptyComponent={<EmptyState title="No members yet" message="Members who join will show up here." />}
  />;

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <StackHeader title="Members" subtitle={community && !state.isBlocked ? `${community.name} · ${formatMemberCount(memberCountOf(community))}` : community?.name} />
    {body}
  </View>;
}

function displayName(member: Member): string { return member.user?.name || member.user?.username || ''; }

function MemberRow({ member }: { member: Member }) {
  const name = displayName(member) || 'Backspace member';
  const badge = permissionPower(member.role) >= BADGE_MIN ? permissionLabel(member.role) : null;
  return <View style={styles.row} accessible accessibilityLabel={`${name}${member.user?.username ? `, @${member.user.username}` : ''}${badge ? `, ${badge}` : ''}`}>
    <UserAvatar user={member.user} size={40} />
    <View style={styles.copy}>
      <Text style={styles.name} numberOfLines={1}>{name}</Text>
      {member.user?.username ? <Text style={styles.handle} numberOfLines={1}>@{member.user.username}</Text> : null}
    </View>
    {badge ? <View style={styles.badge}><Text style={styles.badgeText}>{badge}</Text></View> : null}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  copy: { flex: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  handle: { color: colors.ink3, fontSize: 13, marginTop: 1 },
  badge: { borderRadius: 999, backgroundColor: colors.brandSoft, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: colors.brand2, fontSize: 11, fontWeight: '800' },
});
