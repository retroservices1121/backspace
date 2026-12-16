import type { ProfileMedia } from '@backspace/api-client';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { colors } from '@/constants/theme';
import { profileMediaUrl } from './media';

/**
 * Avatar with web's fallback (the brand purple → orange gradient when there is no readable photo).
 * Organisations get a rounded square, like web `NewProfileScreen`.
 */
export function ProfileAvatar({ media, size = 42, square = false, uri }: { media?: ProfileMedia | null; size?: number; square?: boolean; uri?: string | null }) {
  const source = uri ?? profileMediaUrl(media);
  const radius = square ? Math.round(size * 0.22) : size / 2;
  return <View style={[styles.frame, { width: size, height: size, borderRadius: radius }]}>
    {source
      ? <Image accessibilityIgnoresInvertColors source={{ uri: source }} contentFit="cover" transition={120} style={StyleSheet.absoluteFill} />
      : <LinearGradient colors={['#5822FB', '#FF8800']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />}
  </View>;
}

const styles = StyleSheet.create({ frame: { overflow: 'hidden', backgroundColor: colors.surfaceRaised } });
