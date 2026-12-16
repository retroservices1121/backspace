import { type Comment, getPost } from '@backspace/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Platform, RefreshControl, StyleSheet, Text, type TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BackHeader } from '@/components/back-header';
import { EmptyState, LoadingState } from '@/components/screen-state';
import { canReadPost, wantsReplyFocus } from '@/features/posts/feed-core';
import { colors } from '@/constants/theme';
import { CommentRow } from '@/features/posts/comment-row';
import { findCachedPost } from '@/features/posts/post-cache';
import { PostCard } from '@/features/posts/post-card';
import { ReplyComposer } from '@/features/posts/reply-composer';
import { useCommentActions, useComments } from '@/features/posts/use-comments';
import { useRecordView } from '@/features/posts/use-record-view';
import { useViewer } from '@/hooks/use-viewer';
import { apiClient } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';

/** Post thread (web `/post/[uuid]`): the post, its replies (with likes) and a docked reply box. */
export default function PostThreadScreen() {
  const { uuid: rawUuid, reply } = useLocalSearchParams<{ uuid: string; reply?: string }>();
  const uuid = typeof rawUuid === 'string' ? rawUuid : '';
  // Opened from a Reply button (`?reply=1`): focus the reply box once it mounts.
  const focusReply = wantsReplyFocus(reply);
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const viewer = useViewer();
  const replyRef = useRef<TextInput>(null);
  const [refreshing, setRefreshing] = useState(false);

  const post = useQuery({
    queryKey: queryKeys.post(uuid),
    queryFn: () => getPost(apiClient, { uuid }),
    enabled: Boolean(uuid),
    placeholderData: () => findCachedPost(queryClient, uuid),
  });
  const data = post.data && canReadPost(post.data) ? post.data : null;
  const comments = useComments(data?.id);
  const commentActions = useCommentActions(data?.id ?? '');
  const recordView = useRecordView();

  useEffect(() => { if (data && !post.isPlaceholderData) recordView(data); }, [data, post.isPlaceholderData, recordView]);

  async function refresh() {
    setRefreshing(true);
    try { await Promise.all([post.refetch(), comments.refetch()]); } finally { setRefreshing(false); }
  }

  const viewerId = viewer?.id ?? null;
  const renderComment = ({ item }: { item: Comment }) => <CommentRow
    comment={item}
    isAuthor={Boolean(viewerId && viewerId === item.author.id)}
    onToggleLike={commentActions.toggleLike}
    onDelete={commentActions.remove}
    onEdit={commentActions.edit}
  />;

  if (!data) {
    return <View style={[styles.screen, { paddingTop: insets.top }]}>
      <BackHeader title="Post" />
      {post.isPending ? <LoadingState label="Loading post" />
        : post.isError ? <EmptyState title="Couldn’t load this post" message={post.error instanceof Error ? post.error.message : 'Something went wrong.'} onRetry={() => post.refetch()} />
          : <EmptyState title="Not available in the app" message="This post may be restricted or deleted." />}
    </View>;
  }

  const repliesOff = data.enableComments === false;
  const header = <View>
    <PostCard post={data} variant="detail" onDeleted={() => router.back()} onReply={repliesOff ? undefined : () => replyRef.current?.focus()} />
    <Text style={styles.section}>Replies</Text>
  </View>;

  let empty;
  if (comments.isPending) empty = <View style={styles.pad}><ActivityIndicator color={colors.brand2} /></View>;
  else if (comments.isError) empty = <EmptyState title="Couldn’t load replies" message={comments.error instanceof Error ? comments.error.message : 'Something went wrong.'} onRetry={() => comments.refetch()} />;
  else empty = <Text style={styles.none}>{repliesOff ? 'Replies are turned off for this post.' : 'No replies yet. Be the first.'}</Text>;

  return <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={[styles.screen, { paddingTop: insets.top }]}>
    <BackHeader title="Post" />
    <FlatList
      data={comments.data ?? []}
      keyExtractor={(item) => item.id}
      renderItem={renderComment}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.brand2} colors={[colors.brand2]} progressBackgroundColor={colors.surface} />}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{ paddingBottom: repliesOff ? insets.bottom + 24 : 24 }}
    />
    {repliesOff ? null : <ReplyComposer ref={replyRef} autoFocus={focusReply} postId={data.id} replyTo={data.author.username} bottomInset={insets.bottom} />}
  </KeyboardAvoidingView>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  section: { color: colors.ink3, fontSize: 12, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 },
  none: { color: colors.ink3, fontSize: 14, textAlign: 'center', padding: 28 },
  pad: { padding: 28 },
});
