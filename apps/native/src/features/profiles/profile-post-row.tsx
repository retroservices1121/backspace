import type { ProfilePost, ProfileReply, PublicUser } from '@backspace/api-client';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { memo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors } from '@/constants/theme';
import { HeartIcon, ReplyIcon, RepostIcon, VerifiedBadge } from './icons';
import { profileMediaUrl } from './media';
import { MentionText } from './mention-text';
import { ProfileAvatar } from './profile-avatar';
import { isVideoPath, profileHref, shortAge, shortCount } from './profile-core';

/**
 * Profile-tab post. Renders the same feed `Post` payload as the home feed card (author, community
 * channel, text, images, engagement counts). When the shared feed `PostCard` is available, swap it in
 * here; the tab caches already live under `['posts']` so its optimistic engagement updates apply.
 */
export const ProfilePostRow = memo(function ProfilePostRow({ post }: { post: ProfilePost }) {
  if (post.canRead === false) {
    return <View style={styles.row}><Text style={styles.locked}>This post is not available in the app.</Text></View>;
  }
  const community = post.message?.community?.name;
  const channel = post.message?.channel?.name;
  const images = post.media.filter((media) => !isVideoPath(media)).map((media) => profileMediaUrl(media)).filter((uri): uri is string => Boolean(uri)).slice(0, 4);
  const liked = post.likes.length > 0;
  const reposted = post.reposts.length > 0;
  return <View style={styles.row}>
    <AuthorLine author={post.author} createdAt={post.createdAt} />
    {community ? <Text style={styles.channel} numberOfLines={1}>{community}{channel ? ` · #${channel}` : ''}</Text> : null}
    {post.title ? <Text style={styles.title}>{post.title}</Text> : null}
    {post.text ? <MentionText text={post.text} style={styles.text} numberOfLines={12} /> : null}
    {images.length > 0 ? <View style={styles.grid}>
      {images.map((uri) => <Image key={uri} accessibilityIgnoresInvertColors source={{ uri }} contentFit="cover" transition={120} style={[styles.image, images.length === 1 ? styles.imageSingle : styles.imageTile]} />)}
    </View> : null}
    <View style={styles.counts} accessible accessibilityLabel={`${post._count.comments} replies, ${post._count.reposts} reposts, ${post._count.likes} likes`}>
      <Count icon={<ReplyIcon color={colors.ink3} width={17} height={17} />} value={post._count.comments} />
      <Count icon={<RepostIcon color={reposted ? colors.green2 : colors.ink3} width={17} height={17} />} value={post._count.reposts} active={reposted ? colors.green2 : undefined} />
      <Count icon={<HeartIcon color={liked ? colors.pink : colors.ink3} filled={liked} width={17} height={17} />} value={post._count.likes} active={liked ? colors.pink : undefined} />
    </View>
  </View>;
});

/** A reply with the post it answers, like web's profile Replies tab. */
export const ProfileReplyRow = memo(function ProfileReplyRow({ reply }: { reply: ProfileReply }) {
  const parent = reply.post;
  const parentAuthor = parent?.author?.username;
  const liked = reply.likes.length > 0;
  return <View style={styles.row}>
    {reply.author ? <AuthorLine author={reply.author} createdAt={reply.createdAt} /> : null}
    {parentAuthor ? <Text style={styles.replyingTo}>Replying to <Text style={styles.link} accessibilityRole="link" onPress={() => router.push(profileHref(parentAuthor))}>@{parentAuthor}</Text></Text> : null}
    {reply.text ? <MentionText text={reply.text} style={styles.text} numberOfLines={12} /> : null}
    {parent?.text ? <View style={styles.quote}><Text style={styles.quoteText} numberOfLines={3}>{parent.text}</Text></View> : null}
    <View style={styles.counts}>
      <Count icon={<HeartIcon color={liked ? colors.pink : colors.ink3} filled={liked} width={17} height={17} />} value={reply._count?.likes ?? 0} active={liked ? colors.pink : undefined} />
    </View>
  </View>;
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

function Count({ icon, value, active }: { icon: ReactNode; value: number; active?: string }) {
  return <View style={styles.count}>{icon}<Text style={[styles.countText, active ? { color: active } : null]}>{value > 0 ? shortCount(value) : ''}</Text></View>;
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, gap: 8 },
  locked: { color: colors.ink3, fontSize: 14 },
  author: { flexDirection: 'row', alignItems: 'center', gap: 10, alignSelf: 'flex-start', maxWidth: '100%' },
  authorCopy: { flexShrink: 1 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  name: { color: colors.ink, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  handle: { color: colors.ink3, fontSize: 13, marginTop: 1 },
  channel: { color: colors.brand2, fontSize: 12, fontWeight: '600' },
  title: { color: colors.ink, fontSize: 16, fontWeight: '800' },
  text: { color: colors.ink, fontSize: 15, lineHeight: 21 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, borderRadius: 14, overflow: 'hidden' },
  image: { backgroundColor: colors.surfaceRaised },
  imageSingle: { width: '100%', aspectRatio: 16 / 10 },
  imageTile: { width: '49%', aspectRatio: 1 },
  counts: { flexDirection: 'row', gap: 28, marginTop: 2 },
  count: { flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 40 },
  countText: { color: colors.ink3, fontSize: 13 },
  replyingTo: { color: colors.ink3, fontSize: 13 },
  link: { color: colors.brand2, fontWeight: '600' },
  quote: { borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 10, backgroundColor: colors.surface },
  quoteText: { color: colors.ink2, fontSize: 14, lineHeight: 19 },
});
