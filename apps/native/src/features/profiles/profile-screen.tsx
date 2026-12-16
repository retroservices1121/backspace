import type { Profile, ProfilePost, ProfileReply } from '@backspace/api-client';
import { type ReactNode, useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, type ListRenderItem, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { colors } from '@/constants/theme';
import { ProfileHeader, ProfileTabsBar } from './profile-header';
import { errorMessage, type ProfileTab, shortCount } from './profile-core';
import { ProfilePostRow, ProfileReplyRow } from './profile-post-row';
import { ProfileTopBar } from './profile-top-bar';
import { useProfile, useProfilePosts, useProfileReplies } from './use-profiles';

type Row =
  | { key: string; kind: 'header'; profile: Profile }
  | { key: string; kind: 'tabs' }
  | { key: string; kind: 'post'; post: ProfilePost }
  | { key: string; kind: 'reply'; reply: ProfileReply }
  | { key: string; kind: 'status'; node: ReactNode };

const EMPTY_COPY: Record<ProfileTab, { self: string; other: string }> = {
  posts: { self: 'You have not posted yet.', other: 'No posts yet.' },
  replies: { self: 'You have not replied to anything yet.', other: 'No replies yet.' },
  media: { self: 'Photos you post will show up here.', other: 'No photos or videos yet.' },
  likes: { self: 'Posts you like will show up here.', other: 'No liked posts yet.' },
};

type Props = {
  username: string;
  isSelf: boolean;
  /** Bottom space under the list (tab bar height on the Profile tab, safe area elsewhere). */
  bottomInset: number;
  /** Top bar actions; the title comes from the profile. */
  topBarRight?: ReactNode;
  /** Show a back button (pushed screens) or not (the Profile tab). */
  back?: boolean;
};

/**
 * A profile: header, sticky Posts / Replies / Media / Likes tabs and the active tab's list, with pull to
 * refresh. Each tab endpoint returns its newest 50 rows and has no cursor, so there is nothing further
 * to page in.
 */
export function ProfileScreen({ username, isSelf, bottomInset, topBarRight, back = true }: Props) {
  const [tab, setTab] = useState<ProfileTab>('posts');
  const profile = useProfile(username);
  const postTab = tab === 'replies' ? 'posts' : tab;
  const posts = useProfilePosts(username, postTab, tab !== 'replies' && Boolean(profile.data));
  const replies = useProfileReplies(username, tab === 'replies' && Boolean(profile.data));
  const active = tab === 'replies' ? replies : posts;
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await Promise.all([profile.refetch(), active.refetch()]);
    } finally {
      setRefreshing(false);
    }
  }, [profile, active]);

  const rows = useMemo<Row[]>(() => {
    if (!profile.data) return [];
    const list: Row[] = [{ key: 'header', kind: 'header', profile: profile.data }, { key: 'tabs', kind: 'tabs' }];
    if (active.isPending) {
      list.push({ key: 'status', kind: 'status', node: <ActivityIndicator color={colors.brand2} style={styles.tabLoading} /> });
    } else if (active.isError && !active.data) {
      list.push({ key: 'status', kind: 'status', node: <EmptyState title="Could not load this tab" message={errorMessage(active.error)} onRetry={() => active.refetch()} /> });
    } else if (tab === 'replies') {
      const items = replies.data ?? [];
      if (items.length === 0) list.push({ key: 'status', kind: 'status', node: <Text style={styles.empty}>{EMPTY_COPY.replies[isSelf ? 'self' : 'other']}</Text> });
      for (const reply of items) list.push({ key: `reply-${reply.id}`, kind: 'reply', reply });
    } else {
      const items = posts.data ?? [];
      if (items.length === 0) list.push({ key: 'status', kind: 'status', node: <Text style={styles.empty}>{EMPTY_COPY[tab][isSelf ? 'self' : 'other']}</Text> });
      for (const post of items) list.push({ key: `post-${post.id}`, kind: 'post', post });
    }
    return list;
  }, [profile.data, active, tab, replies.data, posts.data, isSelf]);

  const renderItem = useCallback<ListRenderItem<Row>>(({ item }) => {
    switch (item.kind) {
      case 'header': return <ProfileHeader profile={item.profile} isSelf={isSelf} />;
      case 'tabs': return <ProfileTabsBar active={tab} onChange={setTab} />;
      case 'post': return <ProfilePostRow post={item.post} />;
      case 'reply': return <ProfileReplyRow reply={item.reply} />;
      case 'status': return <View>{item.node}</View>;
    }
  }, [isSelf, tab]);

  const title = profile.data?.name || profile.data?.username || (username ? `@${username}` : 'Profile');
  const subtitle = profile.data ? `${shortCount(profile.data._count.posts)} ${profile.data._count.posts === 1 ? 'post' : 'posts'}` : undefined;

  let body: ReactNode;
  if (!username || profile.isPending) {
    body = username ? <LoadingState label="Loading profile" /> : <EmptyState title="Profile unavailable" message="We could not tell whose profile to open." />;
  } else if (profile.isError && !profile.data) {
    body = <EmptyState title="Could not load this profile" message={errorMessage(profile.error)} onRetry={() => profile.refetch()} />;
  } else if (!profile.data) {
    body = <EmptyState title="This account doesn't exist" message={`Nobody is using @${username}. Try searching for another person.`} />;
  } else {
    body = <FlatList
      data={rows}
      keyExtractor={(row) => row.key}
      renderItem={renderItem}
      stickyHeaderIndices={[1]}
      contentContainerStyle={{ paddingBottom: bottomInset + 24 }}
      scrollIndicatorInsets={{ bottom: bottomInset }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.brand2} colors={[colors.brand2]} progressBackgroundColor={colors.surface} />}
      initialNumToRender={8}
      windowSize={9}
    />;
  }

  return <View style={styles.screen}>
    <ProfileTopBar title={title} subtitle={subtitle} back={back} right={topBarRight} />
    {body}
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  tabLoading: { marginTop: 40 },
  empty: { color: colors.ink3, fontSize: 14, textAlign: 'center', paddingHorizontal: 32, paddingVertical: 48 },
});
