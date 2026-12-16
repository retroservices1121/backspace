import type { ApiClient } from '../client';
import { ApiError } from '../errors';
import { type CreateAvatarMediaBody, createdMediaSchema, type CreatePostMediaBody, type CreateUploadUrlBody, MEDIA_HOST, uploadUrlResponseSchema, type UploadUrlResponse } from '../schemas/media';

/**
 * POST /media/upload-url: asks the server for a presigned R2 PUT URL. The caller must already have a
 * User row (the route looks the caller up by auth id). Never log the returned `uploadUrl`.
 */
export function createUploadUrl(client: ApiClient, body: CreateUploadUrlBody): Promise<UploadUrlResponse> {
  return client.request('/media/upload-url', { method: 'POST', body, schema: uploadUrlResponseSchema });
}

/**
 * POST /media: writes the Media row. The route answers a failed write with an error status; a 2xx answer
 * without the saved row (a JSON object) is still treated as a failure.
 */
export async function createAvatarMedia(client: ApiClient, body: CreateAvatarMediaBody): Promise<void> {
  const media = await client.request('/media', { method: 'POST', body });
  if (typeof media !== 'object' || media === null) throw new ApiError(500, 'Your profile photo could not be saved.', 'media_not_created');
}

/** Same as web `defaultAvatar()` (apps/web/src/utils/constants.ts): `default/user/<1..16>.png`. */
export function defaultAvatarPath(random: () => number = Math.random): string {
  return `default/user/${Math.floor(random() * 16) + 1}.png`;
}

/** POST /media for one of the stock default avatars (no bytes uploaded). */
export function createDefaultAvatarMedia(client: ApiClient, authId: string): Promise<void> {
  return createAvatarMedia(client, { type: 'AVATAR', host: MEDIA_HOST, path: defaultAvatarPath(), fileExtension: 'PNG', avatarUser: { connect: { authId } } });
}

/** A local file to upload as post media. Mirrors `AvatarUpload` (endpoints/onboarding.ts). */
export interface MediaUpload {
  /** Only its extension is used, to build the storage path. */
  fileName: string;
  contentType: string;
  fileExtension: string;
  /** PUTs the file bytes to `uploadUrl` with only `Content-Type: contentType`. Throws on failure. */
  put(uploadUrl: string, contentType: string): Promise<void>;
}

/**
 * Uploads a post attachment the way web does (hooks/usePost.ts `createPost`): presigned URL for
 * `POST` media owned by the caller's uuid, PUT the bytes to R2, then POST /media. Returns the Media id
 * to send as `mediaId` with the post.
 */
export async function createPostMedia(client: ApiClient, ownerUuid: string, upload: MediaUpload): Promise<string> {
  const { uploadUrl, path } = await createUploadUrl(client, { type: 'POST', id: ownerUuid, fileName: upload.fileName, contentType: upload.contentType });
  await upload.put(uploadUrl, upload.contentType);
  const body: CreatePostMediaBody = { type: 'POST', host: MEDIA_HOST, path, fileExtension: upload.fileExtension };
  const media = await client.request('/media', { method: 'POST', body, schema: createdMediaSchema });
  return media.id;
}
