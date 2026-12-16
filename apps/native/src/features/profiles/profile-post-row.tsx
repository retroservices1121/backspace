import type { ProfileMedia, ProfilePost, ProfileReply, PublicUser } from '@backspace/api-client';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { chrome, colors } from '@/constants/theme';
import { BookmarkIcon, HeartIcon, PlayIcon, ReplyIcon, RepostIcon, VerifiedBadge } from './icons';
import { profileMediaUrl } from './media';
import { MentionText } from './mention-text';
import { engagementCount } from './post-engagement-core';
import { ProfileAvatar } from './profile-avatar';
import { isVideoPath, profileHref, richPlainText, shortAge, shortCount } from './profile-core';
import { useEngagementToggle } from './use-post-engagement';

/** Opens a post's thread; `reply` focuses the reply box. */
export function openPostThread(uuid: string, reply = false) {
  router.push({ pathname: '/post/[uuid]', params: reply ? { uuid, reply: '1' } : { uuid } });
}

type PostRowProps = {
  post: ProfilePost;
  /** `feed` clamps long text and opens the thread on tap; `detail` (the thread screen) shows everything. */
  variant?: 'feed' | 'detail';
  /** Reply button handler; defaults to opening the thread with the reply box focused. */
  onReply?: () => void;
};

/**
 * Profile-tab / thread post, mirroring the feed card (web `Post/NewPost.tsx`): author, community channel,
 * text with @mentions, photos and videos, and reply / repost / like / bookmark actions. Engagement is
 * optimistic and patches every cached copy under `['posts']`, so the feed and other tabs stay in sync.
 */
export const ProfilePostRow = memo(function ProfilePostRow({ post, variant = 'feed', onReply }: PostRowProps) {
  if (post.canRead === false) {
    return <View style={styles.row}><Text style={styles.locked}>This post is not available in the app.</Text></View>;
  }
  const feed = variant === 'feed';
  const community = post.message?.community?.name;
  const channel = post.message?.channel?.name;
  const media = post.media.filter((item) => profileMediaUrl(item)).slice(0, 4);
  return <Pressable
    accessibilityHint={feed ? 'Opens the post' : undefined}
    disabled={!feed}
    onPress={feed ? () => openPostThread(post.uuid) : undefined}
    style={({ pressed }) => [styles.row, pressed && feed && styles.pressed]}
  >
    <AuthorLine author={post.author} createdAt={post.createdAt} />
    {community ? <Text style={styles.channel} numberOfLines={1}>{community}{channel ? ` · #${channel}` : ''}</Text> : null}
    {post.title ? <Text style={styles.title}>{post.title}</Text> : null}
    {post.text ? <MentionText text={post.text} style={feed ? styles.text : styles.textDetail} numberOfLines={feed ? 12 : undefined} /> : null}
    {media.length > 0 ? <View style={styles.grid}>
      {media.map((item) => <MediaTile key={item.path} media={item} single={media.length === 1} />)}
    </View> : null}
    <ActionBar post={post} onReply={onReply ?? (() => openPostThread(post.uuid, true))} />
  </Pressable>;
});

function MediaTile({ media, single }: { media: ProfileMedia; single: boolean }) {
  const uri = profileMediaUrl(media);
  if (!uri) return null;
  const tileStyle = [styles.image, single ? styles.imageSingle : styles.imageTile];
  if (!isVideoPath(media)) {
    return <Image accessibilityIgnoresInvertColors source={{ uri }} contentFit="cover" transition={120} style={tileStyle} />;
  }
  // No in-app video player yet: show a video tile that plays in the system viewer.
  return <Pressable accessibilityRole="button" accessibilityLabel="Play video" onPress={() => void openBrowserAsync(uri)} style={[tileStyle, styles.video]}>
    <View style={styles.play}><PlayIcon color={chrome.onScrim} size={24} /></View>
  </Pressable>;
}

function ActionBar({ post, onReply }: { post: ProfilePost; onReply: () => void }) {
  const repost = useEngagementToggle(post, 'repost');
  const like = useEngagementToggle(post, 'like');
  const bookmark = useEngagementToggle(post, 'bookmark');
  const replies = post._count.comments;
  const repliesOff = post.enableComments === false;
  return <View style={styles.counts}>
    <Action
      label={repliesOff ? `Replies are turned off, ${replies} replies` : `Reply, ${replies} replies`}
      disabled={repliesOff}
      onPress={onReply}
      icon={<ReplyIcon color={colors.ink3} width={18} height={18} />}
      value={replies}
    />
    <Action
      label={repost.active ? 'Undo repost' : 'Repost'}
      selected={repost.active}
      busy={repost.pending}
      onPress={repost.toggle}
      icon={<RepostIcon color={repost.active ? colors.green2 : colors.ink3} width={18} height={18} />}
      value={engagementCount(post, 'repost')}
      activeColor={repost.active ? colors.green2 : undefined}
    />
    <Action
      label={like.active ? 'Unlike' : 'Like'}
      selected={like.active}
      busy={like.pending}
      onPress={like.toggle}
      icon={<HeartIcon color={like.active ? colors.pink : colors.ink3} filled={like.active} width={18} height={18} />}
      value={engagementCount(post, 'like')}
      activeColor={like.active ? colors.pink : undefined}
    />
    <Action
      label={bookmark.active ? 'Remove bookmark' : 'Bookmark'}
      selected={bookmark.active}
      busy={bookmark.pending}
      onPress={bookmark.toggle}
      icon={<BookmarkIcon color={bookmark.active ? colors.brand2 : colors.ink3} filled={bookmark.active} width={18} height={18} />}
    />
  </View>;
}

type ActionProps = { label: string; icon: ReactNode; onPress: () => void; value?: number; activeColor?: string; selected?: boolean; busy?: boolean; disabled?: boolean };

function Action({ label, icon, onPress, value, activeColor, selected, busy, disabled }: ActionProps) {
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={value !== undefined && value > 0 && !label.includes(String(value)) ? `${label}, ${value}` : label}
    accessibilityState={{ selected, busy, disabled }}
    disabled={disabled}
    hitSlop={8}
    onPress={onPress}
    style={({ pressed }) => [styles.count, pressed && styles.actionPressed, disabled && styles.disabled]}
  >
    {icon}
    {value !== undefined ? <Text style={[styles.countText, activeColor ? { color: activeColor } : null]}>{value > 0 ? shortCount(value) : ''}</Text> : null}
  </Pressable>;
}

type ReplyRowProps = {
  reply: ProfileReply;
  /** Profile Replies tab: show the parent post and open its thread on tap. Off inside a thread. */
  showParent?: boolean;
};

/** A reply, with the post it answers on the profile Replies tab (web profile Replies tab). */
export const ProfileReplyRow = memo(function ProfileReplyRow({ reply, showParent = true }: ReplyRowProps) {
  const parent = showParent ? reply.post : null;
  const parentAuthor = parent?.author?.username;
  const liked = reply.likes.length > 0;
  const likes = reply._count?.likes ?? 0;
  const parentText = parent?.text ? richPlainText(parent.text) : '';
  return <Pressable
    accessibilityHint={parent ? 'Opens the post this replies to' : undefined}
    disabled={!parent}
    onPress={parent ? () => openPostThread(parent.uuid) : undefined}
    style={({ pressed }) => [styles.row, pressed && parent ? styles.pressed : null]}
  >
    {reply.author ? <AuthorLine author={reply.author} createdAt={reply.createdAt} /> : null}
    {parentAuthor ? <Text style={styles.replyingTo}>Replying to <Text style={styles.link} accessibilityRole="link" onPress={() => router.push(profileHref(parentAuthor))}>@{parentAuthor}</Text></Text> : null}
    {reply.text ? <MentionText text={reply.text} style={styles.text} numberOfLines={showParent ? 12 : undefined} /> : null}
    {parentText ? <View style={styles.quote}><Text style={styles.quoteText} numberOfLines={3}>{parentText}</Text></View> : null}
    <View style={styles.counts} accessible accessibilityLabel={`${likes} ${likes === 1 ? 'like' : 'likes'}`}>
      <View style={styles.count}>
        <HeartIcon color={liked ? colors.pink : colors.ink3} filled={liked} width={17} height={17} />
        <Text style={[styles.countText, liked ? { color: colors.pink } : null]}>{likes > 0 ? shortCount(likes) : ''}</Text>
      </View>
    </View>
  </Pressable>;
});

function AuthorLine({ author, createdAt }: { author: PublicUser; createdAt: string }) {
  const name = author.name || author.username;
  return <Pressable accessibilityRole="link" accessibilityLabel={`Open ${name}'s profile`} onPress={() => router.push(profileHref(author.username))} style={styles.author} hitSlop={4}>
    <ProfileAvatar media={author.avatar} size={36} square={author.accountType === 'ORG'} />
    <View style={styles.authorCopy}>
      <View style={styles.nameLine}>
        <Text style={styles.name} numberOfLines={1}>{name}</Text>
        {author.verified ? <VerifiedBadge color={author.accountType === 'ORG' ? colors.ink : colors.brand2} size={15} /> : null}
      </View>
      <Text style={styles.handle} numberOfLines={1}>@{author.username} · {shortAge(createdAt)}</Text>
    </View>
  </Pressable>;
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, gap: 8 },
  pressed: { backgroundColor: colors.surface },
  locked: { color: colors.ink3, fontSize: 14 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'flex-start', maxWidth: '100%' },
  authorCopy: { flexShrink: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { color: colors.ink, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  handle: { color: colors.ink3, fontSize: 13, marginTop: 1 },
  channel: { color: colors.brand2, fontSize: 12, fontWeight: '600' },
  title: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  textDetail: { color: colors.ink, fontSize: 17, lineHeight: 24 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, borderRadius: 14, overflow: 'hidden' },
  image: { backgroundColor: colors.surfaceRaised },
  imageSingle: { width: '100%', aspectRatio: 16 / 10 },
  imageTile: { width: '49%', aspectRatio: 1 },
  video: { alignItems: 'center', justifyContent: 'center' },
  play: { width: 52, height: 52, borderRadius: 26, backgroundColor: chrome.scrim, alignItems: 'center', justifyContent: 'center' },
  counts: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 2, paddingRight: 8 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 44, minHeight: 32, borderRadius: 16 },
  actionPressed: { opacity: 0.6 },
  disabled: { opacity: 0.4 },
  countText: { color: colors.ink3, fontSize: 13 },
  replyingTo: { color: colors.ink3, fontSize: 13 },
  link: { color: colors.brand2, fontWeight: '600' },
  quote: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 10, backgroundColor: colors.surface },
  quoteText: { color: colors.ink2, fontSize: 14, lineHeight: 19 },
});
