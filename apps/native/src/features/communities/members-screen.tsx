import { type Member, updateMemberRole } from '@backspace/api-client';
import { useMemo, useState } from 'react';
import { Alert, Pressable, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { apiClient } from '@/lib/api/client';
import { useAdminWrite } from './use-admin-write';
import { UserAvatar } from './avatars';
import { formatMemberCount, type Permission, permissionLabel, permissionPower, roleOptions } from './community-core';
import { StackHeader } from './stack-header';
import { memberCountOf, useCommunity } from './use-communities';

function roleLabel(role: string) {
  if (role === 'BLOCKED') return 'Banned';
  if (role === 'EVERYONE') return 'Non-member';
  return permissionLabel(role);
}

export function MembersScreen({ uuid }: { uuid: string }) {
  const insets = useSafeAreaInsets();
  // Watch access like the channel screen: a new ban must hide the cached directory promptly.
  const state = useCommunity(uuid, true);
  const { community } = state;
  const write = useAdminWrite(uuid);
  const [expanded, setExpanded] = useState<string>();

  function confirm(member: Member, role: Permission) {
    const id = member.userId;
    if (!community || !id || write.isPending || !roleOptions(community, state.me, member).includes(role)) return;
    const name = member.user?.username ? `@${member.user.username}` : displayName(member);
    const message = role === 'BLOCKED' ? 'They will lose access and cannot rejoin.'
      : role === 'EVERYONE' ? 'They keep a membership record with non-member access.'
      : `Change their role to ${roleLabel(role)}?`;
    Alert.alert(role === 'BLOCKED' ? `Ban ${name}?` : name, message, [
      { text: 'Cancel', style: 'cancel' },
      { text: role === 'BLOCKED' ? 'Ban' : 'Confirm', style: role === 'BLOCKED' ? 'destructive' : 'default', onPress: () => {
        write.mutate(() => updateMemberRole(apiClient, community.id, id, role), {
          onSuccess: () => setExpanded(undefined),
          onError: () => Alert.alert('Could not update role', 'Refresh the list and try again.'),
        });
      } },
    ]);
  }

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
    renderItem={({ item }) => {
      const options = roleOptions(community, state.me, item);
      const open = Boolean(item.userId && expanded === item.userId && options.length);
      return <View>
        <MemberRow member={item} role={item.userId === community.ownerId && community.ownerId ? 'OWNER' : item.role}
          toggle={options.length && !write.isPending ? () => setExpanded(open ? undefined : item.userId) : undefined} open={open} />
        {open && <View style={styles.options}>{options.map(role => {
          const label = role === 'BLOCKED' ? 'Ban' : item.role === 'BLOCKED' && role === 'MEMBER' ? 'Unban as member' : roleLabel(role);
          return <Pressable key={role} disabled={write.isPending} accessibilityRole="button" accessibilityLabel={label}
            style={styles.option} onPress={() => confirm(item, role)}>
            <Text style={{ color: role === 'BLOCKED' ? colors.pink2 : colors.brand2 }}>{label}</Text>
          </Pressable>;
        })}</View>}
      </View>;
    }}
    ListEmptyComponent={<EmptyState title="No members yet" message="Members who join will show up here." />}
  />;

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <StackHeader title="Members" subtitle={community && !state.isBlocked ? `${community.name} · ${formatMemberCount(memberCountOf(community))}` : community?.name} />
    {body}
  </View>;
}

function displayName(member: Member): string { return member.user?.name || member.user?.username || ''; }

function MemberRow({ member, role, toggle, open }: { member: Member; role: string; toggle?: () => void; open: boolean }) {
  const name = displayName(member) || 'Backspace member';
  const badge = roleLabel(role);
  return <Pressable style={styles.row} disabled={!toggle} onPress={toggle} accessibilityRole={toggle ? 'button' : 'text'}
    accessibilityState={toggle ? { expanded: open } : undefined}
    accessibilityLabel={`${name}, ${member.user?.username ?? ''}, ${badge}${toggle ? ', change role' : ''}`}>
    <UserAvatar user={member.user} size={40} />
    <View style={styles.copy}>
      <Text style={styles.name} numberOfLines={1}>{name}</Text>
      {member.user?.username ? <Text style={styles.handle} numberOfLines={1}>@{member.user.username}</Text> : null}
    </View>
    <View style={styles.badge}><Text style={styles.badgeText}>{badge}{toggle ? open ? ' ▴' : ' ▾' : ''}</Text></View>
  </Pressable>;
}

const styles = StyleSheet.create({
  options: { flexDirection: 'row', flexWrap: 'wrap', padding: 12, gap: 8 },
  option: { borderRadius: 14, padding: 13, backgroundColor: colors.surface },
  screen: { flex: 1, backgroundColor: colors.canvas },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  copy: { flex: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 15, fontWeight: '700' },
  handle: { color: colors.ink3, fontSize: 13, marginTop: 1 },
  badge: { borderRadius: 999, backgroundColor: colors.brandSoft, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: colors.brand2, fontSize: 11, fontWeight: '800' },
});
