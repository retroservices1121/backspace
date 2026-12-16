import type { CommunityUser, MediaRow } from '@backspace/api-client';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/constants/theme';
import { communityInitials } from './community-core';
import { resolveMedia } from './use-communities';

/** Community icon: the avatar image, or initials on the brand gradient (web `CommunityIcon`). */
export function CommunityAvatar({ name, media, size = 48 }: { name: string; media?: MediaRow | null; size?: number }) {
  const uri = resolveMedia(media);
  const radius = Math.round(size * 0.3);
  if (uri) return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: radius, backgroundColor: colors.surfaceRaised }} contentFit="cover" accessibilityIgnoresInvertColors />;
  return <LinearGradient colors={[colors.brand, colors.brand2]} style={[styles.center, { width: size, height: size, borderRadius: radius }]}>
    <Text style={[styles.initials, { fontSize: Math.max(11, Math.round(size * 0.32)) }]} numberOfLines={1}>{communityInitials(name)}</Text>
  </LinearGradient>;
}

/** Round user avatar, falling back to the first letter of the display name. */
export function UserAvatar({ user, size = 36 }: { user?: CommunityUser | null; size?: number }) {
  const uri = resolveMedia(user?.avatar);
  const style = { width: size, height: size, borderRadius: size / 2 };
  if (uri) return <Image source={{ uri }} style={[style, { backgroundColor: colors.surfaceRaised }]} contentFit="cover" accessibilityIgnoresInvertColors />;
  const letter = (user?.name || user?.username || '?').trim().slice(0, 1).toUpperCase();
  return <View style={[styles.center, style, { backgroundColor: colors.brandSoft }]}><Text style={[styles.letter, { fontSize: Math.round(size * 0.42) }]}>{letter}</Text></View>;
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  initials: { color: colors.ink, fontWeight: '800', letterSpacing: -0.3 },
  letter: { color: colors.brand2, fontWeight: '800' },
});
