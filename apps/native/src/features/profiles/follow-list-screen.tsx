import type { PublicUser } from '@backspace/api-client';
import { useCallback, useState } from 'react';
import { FlatList, type ListRenderItem, RefreshControl, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { useMe } from '@/hooks/use-me';
import { FollowButton } from './follow-button';
import { errorMessage, sameUsername } from './profile-core';
import { ProfileTopBar } from './profile-top-bar';
import { UserRow } from './user-row';
import { useFollowList } from './use-profiles';

/**
 * Followers or Following for a profile (web `/[username]/followers|following`). The server returns up to
 * 100 people, newest first, with no cursor.
 */
export function FollowListScreen({ username, list }: { username: string; list: 'followers' | 'following' }) {
  const insets = useSafeAreaInsets();
  const me = useMe();
  const query = useFollowList(username, list);
  const [refreshing, setRefreshing] = useState(false);
  const viewer = me.data?.username;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try { await query.refetch(); } finally { setRefreshing(false); }
  }, [query]);

  const renderItem = useCallback<ListRenderItem<PublicUser>>(({ item }) => <UserRow
    user={item}
    trailing={sameUsername(item.username, viewer) ? undefined : <FollowButton accountId={item.id} username={item.username} compact />}
  />, [viewer]);

  const title = list === 'followers' ? 'Followers' : 'Following';
  let body;
  if (query.isPending) body = <LoadingState label={`Loading ${title.toLowerCase()}`} />;
  else if (query.isError && !query.data) body = <EmptyState title={`Could not load ${title.toLowerCase()}`} message={errorMessage(query.error)} onRetry={() => query.refetch()} />;
  else body = <FlatList
    data={query.data}
    keyExtractor={(user) => user.id}
    renderItem={renderItem}
    contentContainerStyle={{ paddingBottom: insets.bottom + 24, flexGrow: 1 }}
    ListEmptyComponent={<EmptyState title={list === 'followers' ? 'No followers yet' : 'Not following anyone yet'} message={list === 'followers' ? `When people follow @${username}, they'll show up here.` : `When @${username} follows people, they'll show up here.`} />}
    refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand2} colors={[colors.brand2]} progressBackgroundColor={colors.surface} />}
  />;

  return <View style={[styles.screen, { paddingTop: insets.top }]}>
    <ProfileTopBar title={title} subtitle={`@${username}`} />
    {body}
  </View>;
}

const styles = StyleSheet.create({ screen: { flex: 1, backgroundColor: colors.canvas } });
