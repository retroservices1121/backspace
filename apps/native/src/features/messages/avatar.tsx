import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';
import { colors } from '@/constants/theme';
import type { DmUserLike } from './messages-core';
import { useMediaUri } from '@/lib/media/media-url';

/** Round user avatar, falling back to the first letter of the display name. */
export function UserAvatar({ user, size = 40 }: { user?: DmUserLike | null; size?: number }) {
  const uri = useMediaUri(user?.avatar);
  const style = { width: size, height: size, borderRadius: size / 2 };
  if (uri) return <Image source={{ uri }} style={[style, styles.image]} contentFit="cover" accessibilityIgnoresInvertColors />;
  const letter = (user?.name || user?.username || '?').trim().slice(0, 1).toUpperCase();
  return <View style={[styles.center, style]}><Text style={[styles.letter, { fontSize: Math.round(size * 0.42) }]}>{letter}</Text></View>;
}

/** Conversation avatar: the other person, or two overlapping avatars for a group. */
export function ConversationAvatar({ others, size = 48 }: { others: readonly DmUserLike[]; size?: number }) {
  if (others.length < 2) return <UserAvatar user={others[0]} size={size} />;
  const small = Math.round(size * 0.7);
  return <View style={{ width: size, height: size }}>
    <View style={styles.back}><UserAvatar user={others[1]} size={small} /></View>
    <View style={[styles.front, { borderRadius: small / 2 + 2 }]}><UserAvatar user={others[0]} size={small} /></View>
  </View>;
}

const styles = StyleSheet.create({
  image: { backgroundColor: colors.surfaceRaised },
  center: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', backgroundColor: colors.brandSoft },
  letter: { color: colors.brand2, fontWeight: '800' },
  back: { position: 'absolute', top: 0, right: 0 },
  front: { position: 'absolute', bottom: 0, left: 0, borderWidth: 2, borderColor: colors.canvas },
});
