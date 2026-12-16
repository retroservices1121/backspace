import type { Media } from '@backspace/api-client';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import { colors } from '@/constants/theme';
import { resolveMediaUrl } from '@/lib/media/media-url';

/**
 * Round avatar with web's fallback: the brand purple → orange gradient when there is no photo (or it is
 * on a legacy host native cannot read).
 */
export function Avatar({ media, size = 42, ring = true }: { media: Media | null | undefined; size?: number; ring?: boolean }) {
  const uri = resolveMediaUrl(media);
  const frame = { width: size, height: size, borderRadius: size / 2 };
  return <View style={[frame, styles.frame, ring && styles.ring]}>
    {uri
      ? <Image accessibilityIgnoresInvertColors source={{ uri }} contentFit="cover" transition={120} style={StyleSheet.absoluteFill} />
      : <LinearGradient colors={['#5822FB', '#FF8800']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />}
  </View>;
}

const styles = StyleSheet.create({
  frame: { overflow: 'hidden', backgroundColor: colors.surfaceRaised },
  ring: { borderWidth: 2, borderColor: 'rgba(123,76,255,0.3)' },
});
