import type { Media, Post } from '@backspace/api-client';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { memo, type ReactNode, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar } from '@/components/avatar';
import { BookmarkIcon, DotsIcon, HeartIcon, MarketsIcon, ReplyIcon, RepostIcon, ShareIcon, VerifiedIcon, ViewsIcon } from '@/components/icons';
import { canReadPost } from '@/features/posts/feed-core';
import { PlayIcon } from '@/features/profiles/icons';
import { colors } from '@/constants/theme';
import { FEATURE_MARKETS } from '@/lib/flags';
import { compactCount, relativeTime } from '@/lib/format-core';
import { canResolveMedia, useMediaUri } from '@/lib/media/media-url';
import { postMediaItems } from '@/lib/media/media-url-core';
import { showOwnPostMenu } from './post-menu';
import { RichText } from './rich-text';
import { usePostActions } from './use-post-actions';

type Props = {
  post: Post;
  /** `feed` clamps the text and opens the thread on tap; `detail` shows everything. */
  variant?: 'feed' | 'detail';
  /** Called after the author deletes the post (the detail screen goes back). */
  onDeleted?: () => void;
  /** Reply button handler; defaults to opening the thread. */
  onReply?: () => void;
};

function openProfile(username: string) {
  router.push(`/u/${encodeURIComponent(username)}`);
}

/** Feed / thread post, mirroring web `Post/NewPost.tsx`. */
export const PostCard = memo(function PostCard({ post, variant = 'feed', onDeleted, onReply }: Props) {
  const actions = usePostActions(post);
  if (!canReadPost(post)) return <View style={styles.root}><Text style={styles.name}>Not available in the app</Text></View>;
  const { author } = post;
  const displayName = author.name || author.username;
  const community = post.message?.community;
  const channel = post.message?.channel;
  const media = postMediaItems(post.media, canResolveMedia);
  const openThread = variant === 'feed' ? () => router.push(`/post/${post.uuid}`) : undefined;
  const replyAction = onReply ?? openThread;

  function openMenu() {
    showOwnPostMenu({
      onEdit: () => router.push({ pathname: '/compose', params: { edit: post.uuid } }),
      onDelete: () => actions.confirmDelete(onDeleted),
    });
  }

  return <Pressable accessibilityHint={openThread ? 'Opens the post' : undefined} disabled={!openThread} onPress={openThread} style={({ pressed }) => [styles.root, pressed && styles.pressed]}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${displayName} profile`} hitSlop={4} onPress={() => openProfile(author.username)}>
      <Avatar media={author.avatar} size={42} />
    </Pressable>
    <View style={styles.body}>
      {community ? <View style={styles.strip}>
        <View style={styles.chip}><View style={styles.chipDot} /><Text numberOfLines={1} style={styles.chipText}>{community.name}</Text></View>
        <Text numberOfLines={1} style={styles.stripText}>{channel ? `#${channel.name}` : 'Posted in community'}</Text>
      </View> : null}
      <View style={styles.head}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${displayName}, @${author.username}`} onPress={() => openProfile(author.username)} style={styles.who}>
          <Text numberOfLines={1} style={styles.name}>{displayName}</Text>
          {author.verified ? <VerifiedIcon color={author.accountType === 'ORG' ? colors.ink : colors.brand2} width={15} height={15} accessibilityLabel="Verified" /> : null}
          <Text numberOfLines={1} style={styles.handle}>@{author.username}</Text>
        </Pressable>
        <Text style={styles.dot}>·</Text>
        <Text style={styles.time}>{relativeTime(post.createdAt)}</Text>
        {post.edited ? <Text style={styles.time}> · edited</Text> : null}
        {actions.isAuthor ? <Pressable accessibilityRole="button" accessibilityLabel="Post options" hitSlop={10} onPress={openMenu} style={styles.menu}>
          <DotsIcon color={colors.ink3} width={18} height={18} />
        </Pressable> : null}
      </View>
      {post.title ? <Text style={styles.title}>{post.title}</Text> : null}
      <RichText value={post.text} numberOfLines={variant === 'feed' ? 6 : undefined} style={variant === 'detail' ? styles.detailText : undefined} />
      {media.map((item, index) => {
        const key = item.media.id ?? `${item.media.path}-${index}`;
        return item.kind === 'video' ? <PostVideo key={key} media={item.media} /> : <PostImage key={key} media={item.media} />;
      })}
      {FEATURE_MARKETS && post.gateMarketId ? <Pressable accessibilityRole="button" accessibilityLabel="Open market" onPress={() => router.push(`/market/${encodeURIComponent(post.gateMarketId ?? '')}`)} style={styles.market}>
        <MarketsIcon color={colors.brand2} width={16} height={16} /><Text style={styles.marketText}>Market</Text>
      </Pressable> : null}
      <View style={styles.actions}>
        <Action label={replyAction ? `Reply, ${post._count.comments}` : `${post._count.comments} replies, replies are off`} count={post._count.comments} disabled={!replyAction} onPress={replyAction} icon={<ReplyIcon color={colors.ink3} width={18} height={18} />} />
        <Action label={actions.reposted ? 'Undo repost' : 'Repost'} count={post._count.reposts} active={actions.reposted} activeColor={colors.green2} onPress={actions.toggleRepost} icon={<RepostIcon color={actions.reposted ? colors.green2 : colors.ink3} width={18} height={18} />} />
        <Action label={actions.liked ? 'Unlike' : 'Like'} count={post._count.likes} active={actions.liked} activeColor={colors.pink} onPress={actions.toggleLike} icon={<HeartIcon filled={actions.liked} color={actions.liked ? colors.pink : colors.ink3} width={18} height={18} />} />
        <Action label={actions.bookmarked ? 'Remove bookmark' : 'Bookmark'} count={post._count.bookmarks} active={actions.bookmarked} activeColor={colors.brand2} onPress={actions.toggleBookmark} icon={<BookmarkIcon filled={actions.bookmarked} color={actions.bookmarked ? colors.brand2 : colors.ink3} width={18} height={18} />} />
        <Pressable accessibilityRole="button" accessibilityLabel="Share" hitSlop={8} onPress={actions.share} style={styles.action}>
          <ShareIcon color={colors.ink3} width={18} height={18} />
        </Pressable>
        <View accessible accessibilityLabel={`${post.viewCount} views`} style={styles.action}>
          <ViewsIcon color={colors.ink3} width={16} height={16} />
          <Text style={styles.count}>{compactCount(post.viewCount)}</Text>
        </View>
      </View>
    </View>
  </Pressable>;
});

function Action({ label, count, icon, onPress, active, activeColor, disabled }: { label: string; count: number; icon: ReactNode; onPress?: () => void; active?: boolean; activeColor?: string; disabled?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: Boolean(active), disabled: Boolean(disabled) }} disabled={disabled} hitSlop={8} onPress={onPress} style={[styles.action, disabled && styles.actionDisabled]}>
    {icon}
    <Text style={[styles.count, active && activeColor ? { color: activeColor } : null]}>{compactCount(count)}</Text>
  </Pressable>;
}

const MIN_RATIO = 0.6;
const MAX_RATIO = 1.9;

function PostImage({ media }: { media: Media }) {
  const uri = useMediaUri(media);
  const [ratio, setRatio] = useState(16 / 9);
  if (!uri) return null;
  return <View style={[styles.media, { aspectRatio: ratio }]}>
    <Image
      accessibilityIgnoresInvertColors
      accessibilityLabel="Post image"
      source={{ uri }}
      contentFit="cover"
      transition={150}
      style={StyleSheet.absoluteFill}
      onLoad={({ source }) => { if (source.width > 0 && source.height > 0) setRatio(Math.min(MAX_RATIO, Math.max(MIN_RATIO, source.width / source.height))); }}
    />
  </View>;
}

/**
 * Video attachment. There is no in-app player module yet (same as profile rows), so the tile plays the
 * file in the system viewer.
 */
function PostVideo({ media }: { media: Media }) {
  const uri = useMediaUri(media);
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel="Play video"
    accessibilityState={{ disabled: !uri }}
    disabled={!uri}
    onPress={uri ? () => void openBrowserAsync(uri) : undefined}
    style={({ pressed }) => [styles.media, styles.video, pressed && styles.videoPressed]}
  >
    <View style={styles.play}><PlayIcon color={colors.ink} size={24} /></View>
  </Pressable>;
}

const styles = StyleSheet.create({
  root: { flexDirection: 'row', gap: 12, paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.canvas },
  pressed: { backgroundColor: colors.canvasRaised },
  body: { flex: 1, minWidth: 0 },
  strip: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: colors.line, backgroundColor: 'rgba(255,255,255,0.04)', maxWidth: '60%' },
  chipDot: { width: 8, height: 8, borderRadius: 2, backgroundColor: colors.brand2 },
  chipText: { color: colors.ink, fontSize: 11, fontWeight: '700' },
  stripText: { color: colors.ink3, fontSize: 11, flexShrink: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 1, minWidth: 0 },
  name: { color: colors.ink, fontSize: 14, fontWeight: '700', flexShrink: 1 },
  handle: { color: colors.ink3, fontSize: 13, flexShrink: 2 },
  dot: { color: 'rgba(255,255,255,0.3)', fontSize: 13 },
  time: { color: colors.ink3, fontSize: 12 },
  menu: { marginLeft: 'auto', width: 28, height: 24, alignItems: 'center', justifyContent: 'center' },
  title: { color: colors.ink, fontSize: 15, fontWeight: '700', marginTop: 4 },
  detailText: { fontSize: 16, lineHeight: 23, marginTop: 2 },
  actionDisabled: { opacity: 0.45 },
  media: { marginTop: 10, width: '100%', borderRadius: 16, overflow: 'hidden', borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  video: { aspectRatio: 16 / 9, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surfaceRaised },
  videoPressed: { opacity: 0.8 },
  play: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(8,7,13,0.6)', alignItems: 'center', justifyContent: 'center' },
  market: { marginTop: 10, alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 999, borderWidth: 1, borderColor: 'rgba(123,76,255,0.4)', paddingHorizontal: 12, paddingVertical: 6 },
  marketText: { color: colors.brand2, fontSize: 13, fontWeight: '700' },
  actions: { marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', maxWidth: 420 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32, paddingHorizontal: 2 },
  count: { color: colors.ink3, fontSize: 12, fontVariant: ['tabular-nums'], minWidth: 8 },
});
