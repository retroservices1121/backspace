import type { ApiClient } from '../client';
import { channelSchema, memberRowSchema } from '../schemas/community';
import { type CommunityChanges, type RoomSettings, savedCommunitySchema } from '../schemas/community-admin';
import { createdMediaSchema, MEDIA_HOST } from '../schemas/media';
import { createUploadUrl, type MediaUpload } from './media';

export function updateCommunity(client: ApiClient, id: string, body: CommunityChanges) {
  return client.request(`/community/${encodeURIComponent(id)}`, { method: 'PUT', body, schema: savedCommunitySchema });
}

export function saveCommunityRoom(client: ApiClient, communityId: string, channel: RoomSettings, roomId?: string) {
  return client.request(roomId ? `/channel/${encodeURIComponent(roomId)}` : '/channel', {
    method: roomId ? 'PUT' : 'POST', body: { communityId, channel }, schema: channelSchema,
  });
}

export function updateMemberRole(client: ApiClient, communityId: string, userId: string, role: string) {
  return client.request(`/member/${encodeURIComponent(communityId)}`, {
    method: 'PUT', body: { userId, role }, schema: memberRowSchema,
  });
}

export async function uploadCommunityMedia(
  client: ApiClient, id: string, type: 'COMMUNITY_AVATAR' | 'COMMUNITY_BANNER', upload: MediaUpload, checkSession: () => void,
) {
  const { fileName, contentType, fileExtension } = upload;
  const { uploadUrl, path } = await createUploadUrl(client, { type, id, fileName, contentType });
  checkSession();
  await upload.put(uploadUrl, contentType);
  checkSession();
  return client.request(`/media?relationId=${encodeURIComponent(id)}`, {
    method: 'PUT', body: { type, host: MEDIA_HOST, path, fileExtension }, schema: createdMediaSchema,
  });
}
