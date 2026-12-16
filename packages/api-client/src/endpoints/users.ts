import type { ApiClient } from '../client';
import { ApiError } from '../errors';
import { MAX_AVATAR_BYTES, MEDIA_HOST, uploadUrlResponseSchema } from '../schemas/media';
import {
  type Profile,
  type ProfileMediaType,
  type ProfilePost,
  type ProfileReply,
  profilePostListSchema,
  profileReplyListSchema,
  profileResponseSchema,
  type PublicUser,
  publicUserListSchema,
  type SetFollowBody,
  type UpdateProfileBody,
} from '../schemas/profile';
import { selfResponseSchema, type User } from '../schemas/user';
import type { AvatarUpload } from './onboarding';

const user = (username: string) => `/users/${encodeURIComponent(username)}`;

/** GET /user/profile?username=: the profile header, or null when nobody has that username. */
export async function getProfile(client: ApiClient, username: string): Promise<Profile | null> {
  const response = await client.request(`/user/profile?username=${encodeURIComponent(username)}`, { schema: profileResponseSchema });
  return response.user;
}

/** GET /users/{username}/posts: the newest 50 posts the viewer may see. */
export function getUserPosts(client: ApiClient, username: string): Promise<ProfilePost[]> {
  return client.request(`${user(username)}/posts`, { schema: profilePostListSchema });
}

/** GET /users/{username}/replies: the newest 50 comments, each with its parent post. */
export function getUserReplies(client: ApiClient, username: string): Promise<ProfileReply[]> {
  return client.request(`${user(username)}/replies`, { schema: profileReplyListSchema });
}

/** GET /users/{username}/media: the newest 50 posts with media. */
export function getUserMedia(client: ApiClient, username: string): Promise<ProfilePost[]> {
  return client.request(`${user(username)}/media`, { schema: profilePostListSchema });
}

/** GET /users/{username}/likes: the 50 posts this user liked most recently. */
export function getUserLikes(client: ApiClient, username: string): Promise<ProfilePost[]> {
  return client.request(`${user(username)}/likes`, { schema: profilePostListSchema });
}

/** The server caps follower/following lists at 100 rows (no cursor). */
export const MAX_FOLLOW_LIST = 100;

function listLimit(limit: number): number {
  return Math.min(MAX_FOLLOW_LIST, Math.max(1, Math.floor(limit)));
}

/** GET /users/{username}/followers?limit=: newest followers first. */
export function getFollowers(client: ApiClient, username: string, limit = MAX_FOLLOW_LIST): Promise<PublicUser[]> {
  return client.request(`${user(username)}/followers?limit=${listLimit(limit)}`, { schema: publicUserListSchema });
}

/** GET /users/{username}/following?limit=: accounts this user follows, newest first. */
export function getFollowing(client: ApiClient, username: string, limit = MAX_FOLLOW_LIST): Promise<PublicUser[]> {
  return client.request(`${user(username)}/following?limit=${listLimit(limit)}`, { schema: publicUserListSchema });
}

/** PUT /follow: follow or unfollow `accountId` as the signed-in caller. */
export async function setFollow(client: ApiClient, body: SetFollowBody): Promise<void> {
  await client.request('/follow', { method: 'PUT', body });
}

/** GET /search/users/{q}: prefix search on username and display name (25 max). Blank queries skip the call. */
export async function searchUsers(client: ApiClient, query: string): Promise<PublicUser[]> {
  const q = query.trim();
  if (!q) return [];
  return client.request(`/search/users/${encodeURIComponent(q)}`, { schema: publicUserListSchema });
}

/** PATCH /user: updates the caller's display name and/or bio. */
export async function updateProfile(client: ApiClient, body: UpdateProfileBody): Promise<User> {
  const saved = await client.request('/user', { method: 'PATCH', body, schema: selfResponseSchema });
  if (!saved) throw new ApiError(500, 'Your profile could not be saved. Try again.', 'user_not_updated');
  return saved;
}

/**
 * Replaces the caller's avatar or banner: presigned upload (POST /media/upload-url, owner = the caller's
 * User uuid), PUT the bytes, then PUT /media to upsert the Media row (web settings/account.tsx).
 *
 * Each request sends whatever token is current, so `isSessionCurrent` (when given) is checked right before
 * every authenticated write: an upload that outlives a sign-out / account switch stops instead of attaching
 * this account's file to the next account.
 */
export async function uploadProfileMedia(
  client: ApiClient,
  type: ProfileMediaType,
  ownerUuid: string,
  file: AvatarUpload,
  isSessionCurrent: () => boolean = () => true,
): Promise<void> {
  if (file.size !== undefined && file.size > MAX_AVATAR_BYTES) throw new ApiError(413, 'File is too large to upload.', 'file_too_large');
  const ensureSession = () => {
    if (!isSessionCurrent()) throw new ApiError(401, 'You were signed out before your photo was saved.', 'session_changed');
  };
  ensureSession();
  const { uploadUrl, path } = await client.request('/media/upload-url', {
    method: 'POST',
    body: { type, id: ownerUuid, fileName: file.fileName, contentType: file.contentType },
    schema: uploadUrlResponseSchema,
  });
  await file.put(uploadUrl, file.contentType);
  ensureSession();
  const media = await client.request('/media', { method: 'PUT', body: { type, host: MEDIA_HOST, path, fileExtension: file.fileExtension } });
  if (typeof media !== 'object' || media === null) throw new ApiError(500, 'Your photo could not be saved.', 'media_not_saved');
}
