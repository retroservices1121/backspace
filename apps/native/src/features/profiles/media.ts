import type { ProfileMedia } from '@backspace/api-client';
import { mediaUrl } from './profile-core';

/** Public read origin for R2 media (not a secret; same value as web NEXT_PUBLIC_R2_PUBLIC_URL). */
const R2_PUBLIC_URL = process.env.EXPO_PUBLIC_R2_PUBLIC_URL ?? '';

/** Public URL for a Media row, or null when it cannot be shown (legacy host, or no R2 origin configured). */
export function profileMediaUrl(media: Pick<ProfileMedia, 'host' | 'path'> | null | undefined): string | null {
  return mediaUrl(media, R2_PUBLIC_URL);
}
