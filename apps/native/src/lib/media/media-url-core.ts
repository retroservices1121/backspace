// Pure media URL resolution. No React Native, Expo or workspace imports, so it compiles on its own for
// `node --test` (see tsconfig.test.json).

export interface MediaRef {
  host: string;
  path: string;
}

/**
 * Public URL of a Media row, like web `mediaToURL` (apps/web/src/api2/storage.ts): R2 rows live under
 * the public R2 origin, URL rows store the full URL. Legacy FIREBASE/SUPABASE rows, NONE, a missing
 * origin, or anything that is not http(s) resolve to null (callers show the placeholder).
 */
export function mediaUrl(media: MediaRef | null | undefined, r2Origin: string | null | undefined): string | null {
  if (!media || !media.path) return null;
  if (media.host === 'R2') {
    const origin = r2Origin?.trim().replace(/\/+$/, '');
    if (!origin || !/^https?:\/\//i.test(origin)) return null;
    return `${origin}/${media.path.replace(/^\/+/, '')}`;
  }
  if (media.host === 'URL') return /^https?:\/\//i.test(media.path) ? media.path : null;
  return null;
}

/** True for media web renders as video (by file extension). Native shows images only. */
export function isVideoMedia(media: { fileExtension?: string | null; path: string }): boolean {
  const extension = (media.fileExtension || media.path.split('.').pop() || '').toLowerCase();
  return ['mp4', 'm4v', 'mov', 'webm', 'avi', 'mkv'].includes(extension);
}
