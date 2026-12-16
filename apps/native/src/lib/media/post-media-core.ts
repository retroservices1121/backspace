// Pure post-attachment rules. No React Native, Expo or workspace imports, so it compiles on its own for
// `node --test` (see tsconfig.test.json).

/** Largest post image (same 10 MB limit as profile photos and api-client MAX_POST_MEDIA_BYTES). */
export const MAX_POST_IMAGE_BYTES = 10_000_000;
/** Largest post video. Web has no client cap (R2 presigned PUT); native caps uploads over mobile data. */
export const MAX_POST_VIDEO_BYTES = 100_000_000;

/** Same list web accepts (`image/png, image/jpeg, image/gif, video/mp4, video/x-m4v, video/*`) plus iOS formats. */
export const POST_MIME_BY_EXTENSION: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
};

export type PostAssetKind = 'image' | 'gif' | 'video';

export interface PickedAssetLike {
  type?: string | null;
  mimeType?: string | null;
  uri: string;
  fileName?: string | null;
  fileSize?: number | null;
}

function extension(name: string | null | undefined): string | null {
  if (!name) return null;
  const base = name.split(/[?#]/)[0]?.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : null;
}

/** File extension of a picked asset: its local file, then its original name, then its MIME subtype. */
export function assetExtension(asset: PickedAssetLike): string {
  const fromMime = asset.mimeType?.split('/')[1]?.toLowerCase();
  const mimeExt = fromMime === 'quicktime' ? 'mov' : fromMime === 'x-m4v' ? 'm4v' : fromMime;
  return extension(asset.uri) ?? extension(asset.fileName) ?? mimeExt ?? 'jpg';
}

/** Image, animated GIF or video, from the picker type, MIME type or extension. */
export function postAssetKind(asset: PickedAssetLike): PostAssetKind {
  const ext = assetExtension(asset);
  if (asset.type === 'video' || asset.mimeType?.startsWith('video/') || POST_MIME_BY_EXTENSION[ext]?.startsWith('video/')) return 'video';
  if (ext === 'gif' || asset.mimeType === 'image/gif') return 'gif';
  return 'image';
}

/** Content-Type to sign and upload with. */
export function assetContentType(asset: PickedAssetLike): string {
  return asset.mimeType || POST_MIME_BY_EXTENSION[assetExtension(asset)] || 'application/octet-stream';
}

export function postAssetLimit(kind: PostAssetKind): number {
  return kind === 'video' ? MAX_POST_VIDEO_BYTES : MAX_POST_IMAGE_BYTES;
}

/** Error copy when the picker already reports a size above the limit for that kind, else null. */
export function postAssetSizeError(asset: PickedAssetLike): string | null {
  const kind = postAssetKind(asset);
  if (typeof asset.fileSize !== 'number' || asset.fileSize <= postAssetLimit(kind)) return null;
  return kind === 'video' ? 'That video is larger than 100 MB. Choose a shorter one.' : `That ${kind === 'gif' ? 'GIF' : 'image'} is larger than 10 MB. Choose a smaller one.`;
}
