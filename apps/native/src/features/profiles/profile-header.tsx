import type { Profile } from '@backspace/api-client';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { LogoMark } from '@/components/icons';
import { colors } from '@/constants/theme';
import { FollowButton } from './follow-button';
import { VerifiedBadge } from './icons';
import { MessageButton } from './message-button';
import { profileMediaUrl } from './media';
import { MentionText } from './mention-text';
import { ProfileAvatar } from './profile-avatar';
import { followListHref, joinedLabel, PROFILE_TABS, type ProfileTab, shortCount } from './profile-core';

const AVATAR = 88;

/** Banner, avatar, name, handle, bio, joined date and follow counts (web `NewProfileScreen`). */
export function ProfileHeader({ profile, isSelf }: { profile: Profile; isSelf: boolean }) {
  const banner = profileMediaUrl(profile.banner);
  const isOrg = profile.accountType === 'ORG';
  const name = profile.name || profile.username;
  const joined = joinedLabel(profile.createdAt);
  const featured = profile.featuredCommunity ?? profile.communities?.[0] ?? null;
  return <View>
    <View style={styles.banner}>
      {banner
        ? <Image accessibilityIgnoresInvertColors source={{ uri: banner }} contentFit="cover" transition={150} style={StyleSheet.absoluteFill} />
        : <BannerFallback />}
    </View>
    <View style={styles.body}>
      <View style={styles.actionsRow}>
        <View style={[styles.avatarRing, { borderRadius: isOrg ? 26 : (AVATAR + 8) / 2 }]}>
          <ProfileAvatar media={profile.avatar} size={AVATAR} square={isOrg} />
        </View>
        <View style={styles.actions}>
          {isSelf
            ? <Pressable accessibilityRole="button" accessibilityLabel="Edit profile" onPress={() => router.push('/settings/profile')} style={({ pressed }) => [styles.outline, pressed && styles.pressed]}><Text style={styles.outlineText}>Edit profile</Text></Pressable>
            : <><MessageButton profile={profile} /><FollowButton accountId={profile.id} username={profile.username} /></>}
        </View>
      </View>
      <View style={styles.nameLine}>
        <Text style={styles.name} numberOfLines={2} accessibilityRole="header">{name}</Text>
        {profile.verified ? <VerifiedBadge color={isOrg ? colors.ink : colors.brand2} size={20} /> : null}
      </View>
      <Text style={styles.handle} numberOfLines={1}>@{profile.username}</Text>
      {profile.bio ? <MentionText text={profile.bio} style={styles.bio} /> : null}
      {joined ? <Text style={styles.joined}>{joined}</Text> : null}
      <View style={styles.counts}>
        <CountLink value={profile._count.following} label="Following" href={followListHref(profile.username, 'following')} />
        <CountLink value={profile._count.followers} label={profile._count.followers === 1 ? 'Follower' : 'Followers'} href={followListHref(profile.username, 'followers')} />
      </View>
      {featured ? <View style={styles.community} accessible accessibilityLabel={`Community: ${featured.name}`}>
        <ProfileAvatar media={featured.avatar} size={36} square />
        <View style={styles.communityCopy}>
          <Text style={styles.communityName} numberOfLines={1}>{featured.name}</Text>
          {featured.description ? <Text style={styles.communityText} numberOfLines={1}>{featured.description}</Text> : null}
        </View>
      </View> : null}
    </View>
  </View>;
}

function CountLink({ value, label, href }: { value: number; label: string; href: `/user/${string}` }) {
  return <Pressable accessibilityRole="link" accessibilityLabel={`${value} ${label}`} onPress={() => router.push(href)} hitSlop={6} style={({ pressed }) => pressed && styles.pressed}>
    <Text style={styles.countText}><Text style={styles.countValue}>{shortCount(value)}</Text> {label}</Text>
  </Pressable>;
}

/** Brand gradient + watermark, like web's banner fallback. */
function BannerFallback() {
  return <>
    <LinearGradient colors={['rgba(88,34,251,0.55)', colors.canvasRaised, 'rgba(255,136,0,0.3)']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
    <View style={styles.watermark} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <LogoMark size={28} />
      <Text style={styles.watermarkText}>backspace</Text>
    </View>
  </>;
}

/** Posts / Replies / Media / Likes segmented tabs. */
export function ProfileTabsBar({ active, onChange }: { active: ProfileTab; onChange: (tab: ProfileTab) => void }) {
  return <View style={styles.tabs} accessibilityRole="tablist">
    {PROFILE_TABS.map((tab) => {
      const selected = tab.key === active;
      return <Pressable key={tab.key} accessibilityRole="tab" accessibilityState={{ selected }} accessibilityLabel={tab.label} onPress={() => onChange(tab.key)} style={styles.tab}>
        <Text style={[styles.tabText, selected && styles.tabTextActive]}>{tab.label}</Text>
        <View style={[styles.tabIndicator, selected && styles.tabIndicatorActive]} />
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  banner: { height: 128, backgroundColor: colors.surface, overflow: 'hidden' },
  watermark: { ...StyleSheet.absoluteFill, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, opacity: 0.6 },
  watermarkText: { color: 'rgba(255,255,255,0.8)', fontSize: 26, fontWeight: '700', letterSpacing: -0.5 },
  body: { paddingHorizontal: 16 },
  actionsRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: -44 },
  avatarRing: { borderWidth: 4, borderColor: colors.canvas, backgroundColor: colors.canvas },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 4 },
  outline: { minHeight: 36, paddingHorizontal: 16, borderRadius: 999, borderWidth: 1, borderColor: colors.lineStrong, alignItems: 'center', justifyContent: 'center' },
  outlineText: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  pressed: { opacity: 0.7 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12 },
  name: { color: colors.ink, fontSize: 21, fontWeight: '800', letterSpacing: -0.3, flexShrink: 1 },
  handle: { color: colors.ink3, fontSize: 14, marginTop: 2, fontVariant: ['tabular-nums'] },
  bio: { color: colors.ink, fontSize: 15, lineHeight: 21, marginTop: 12 },
  joined: { color: colors.ink3, fontSize: 13, marginTop: 10 },
  counts: { flexDirection: 'row', gap: 20, marginTop: 12, marginBottom: 14 },
  countText: { color: colors.ink3, fontSize: 14 },
  countValue: { color: colors.ink, fontWeight: '700' },
  community: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, marginBottom: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  communityCopy: { flex: 1, minWidth: 0 },
  communityName: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  communityText: { color: colors.ink3, fontSize: 12, marginTop: 2 },
  tabs: { flexDirection: 'row', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, backgroundColor: colors.canvas },
  tab: { flex: 1, alignItems: 'center', paddingTop: 12, minHeight: 46 },
  tabText: { color: colors.ink3, fontSize: 14, fontWeight: '600' },
  tabTextActive: { color: colors.ink, fontWeight: '800' },
  tabIndicator: { marginTop: 10, height: 3, width: 36, borderRadius: 2, backgroundColor: 'transparent' },
  tabIndicatorActive: { backgroundColor: colors.brand2 },
});
