// Pure media URL resolution. No React Native, Expo or workspace imports, so it compiles on its own for
// `node --test` (see tsconfig.test.json).

export interface MediaRef {
  host: string;
  path: string;
  type?: string;
}

/** Public (non-secret) storage settings, the same values web reads from NEXT_PUBLIC_* env vars. */
export interface MediaOrigins {
  /** R2 public origin (web NEXT_PUBLIC_R2_PUBLIC_URL). */
  r2?: string | null;
  /** Legacy Firebase Storage bucket (web NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET). */
  firebaseBucket?: string | null;
}

function httpOrigin(value: string | null | undefined): string | null {
  const origin = value?.trim().replace(/\/+$/, '');
  return origin && /^https?:\/\//i.test(origin) ? origin : null;
}

/**
 * URL of a Media row that can be built without a network call, like web `mediaToURL`
 * (apps/web/src/api2/storage.ts): R2 rows live under the public R2 origin, URL rows store the full URL,
 * legacy FIREBASE rows resolve to the bucket's download URL. SUPABASE rows need a signed URL (see
 * `supabaseSignRequest`) and return null here, as do NONE rows, missing config and non-http(s) URLs.
 */
export function mediaUrl(media: MediaRef | null | undefined, origins: MediaOrigins): string | null {
  if (!media || !media.path) return null;
  if (media.host === 'R2') {
    const origin = httpOrigin(origins.r2);
    return origin ? `${origin}/${media.path.replace(/^\/+/, '')}` : null;
  }
  if (media.host === 'URL') return /^https?:\/\//i.test(media.path) ? media.path : null;
  if (media.host === 'FIREBASE') {
    const bucket = origins.firebaseBucket?.trim();
    if (!bucket || !/^[a-z0-9._-]+$/i.test(bucket)) return null;
    return `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(media.path.replace(/^\/+/, ''))}?alt=media`;
  }
  return null;
}

/** Storage bucket for a media use, like web `mediaStorage(type).bucket` (apps/web/src/lib/media.ts). */
export function mediaBucket(type: string | undefined): string {
  switch (type) {
    case 'AVATAR':
    case 'COMMUNITY_AVATAR':
      return 'avatars';
    case 'BANNER':
    case 'COMMUNITY_BANNER':
      return 'banners';
    case 'MESSAGE':
      return 'messages';
    case 'POST':
      return 'posts';
    default:
      return 'errors';
  }
}

/**
 * Supabase Storage sign request for a legacy SUPABASE row (web calls `createSignedUrl(path, 86400)`),
 * or null when it is not a SUPABASE row or the project URL is missing.
 */
export function supabaseSignRequest(media: MediaRef | null | undefined, supabaseUrl: string | null | undefined): { url: string; storageBase: string } | null {
  if (!media || !media.path || media.host !== 'SUPABASE') return null;
  const origin = httpOrigin(supabaseUrl);
  if (!origin) return null;
  const path = media.path.replace(/^\/+/, '').split('/').map(encodeURIComponent).join('/');
  return { url: `${origin}/storage/v1/object/sign/${mediaBucket(media.type)}/${path}`, storageBase: `${origin}/storage/v1` };
}

/** Absolute signed URL from the sign response's (relative) `signedURL`, or null if it is unusable. */
export function supabaseSignedUrl(storageBase: string, body: unknown): string | null {
  const signed = body && typeof body === 'object' ? (body as { signedURL?: unknown; signedUrl?: unknown }) : null;
  const value = signed?.signedURL ?? signed?.signedUrl;
  if (typeof value !== 'string' || !value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  return value.startsWith('/') ? `${storageBase}${value}` : null;
}

/** True for media web renders as video (by file extension). */
export function isVideoMedia(media: { fileExtension?: string | null; path: string }): boolean {
  const extension = (media.fileExtension || media.path.split('.').pop() || '').toLowerCase();
  return ['mp4', 'm4v', 'mov', 'webm', 'avi', 'mkv'].includes(extension);
}

export type PostMediaKind = 'image' | 'video';

/**
 * A post's attachments in order, tagged image / video, keeping only rows `canShow` accepts (rows with no
 * resolvable URL are dropped). Videos are kept so a video-only post is never rendered empty.
 */
export function postMediaItems<T extends { fileExtension?: string | null; path: string }>(media: readonly T[] | null | undefined, canShow: (item: T) => boolean): { media: T; kind: PostMediaKind }[] {
  return (media ?? []).filter(canShow).map((item) => ({ media: item, kind: isVideoMedia(item) ? 'video' : 'image' }));
}
