import { z } from 'zod';
import type { ApiClient } from '../client';
import {
  type ChannelMessage,
  channelMessageSchema,
  type ChannelWithMessages,
  channelWithMessagesSchema,
  type Community,
  type CommunityPreview,
  communityPreviewSchema,
  communitySchema,
  type CreateCommunityBody,
  type CreatedCommunity,
  createdCommunitySchema,
  type Member,
  memberRowSchema,
  type RealtimeTokenRequest,
  realtimeTokenRequestSchema,
  type TrendingCommunity,
  trendingCommunitySchema,
} from '../schemas/community';

const enc = encodeURIComponent;

/** Error code of the 409 POST /community answers when the caller already owns a community. */
export const ALREADY_OWNS_COMMUNITY = 'already-owns-community';

/** GET /communities: every community the caller is a member of. */
export function getMyCommunities(client: ApiClient): Promise<Community[]> {
  return client.request('/communities', { schema: z.array(communitySchema) });
}

/** GET /communities/trending?limit=: joinable, non-archived communities by member count (server caps at 20). */
export function getTrendingCommunities(client: ApiClient, limit = 10): Promise<TrendingCommunity[]> {
  const safe = Math.max(1, Math.min(20, Math.floor(limit)));
  return client.request(`/communities/trending?limit=${safe}`, { schema: z.array(trendingCommunitySchema) });
}

/**
 * GET /community/{uuid}: preview of a joinable, non-archived community by **uuid**. Private, archived or
 * unknown communities answer 404 (`ApiError`).
 */
export function getCommunity(client: ApiClient, uuid: string): Promise<CommunityPreview> {
  return client.request(`/community/${enc(uuid)}`, { schema: communityPreviewSchema });
}

/** POST /member/{communityId}: joins as MEMBER (idempotent: an existing membership is returned as-is). */
export function joinCommunity(client: ApiClient, communityId: string): Promise<Partial<Member>> {
  return client.request(`/member/${enc(communityId)}`, { method: 'POST', schema: memberRowSchema });
}

/** DELETE /member/{communityId}: leaves the community. Blocked members get 403 (a ban cannot be left). */
export function leaveCommunity(client: ApiClient, communityId: string): Promise<Partial<Member>> {
  return client.request(`/member/${enc(communityId)}`, { method: 'DELETE', schema: memberRowSchema });
}

/**
 * POST /community: creates a community owned by the caller, with a default `general` channel. A caller
 * who already owns one gets an `ApiError` with status 409 and code `ALREADY_OWNS_COMMUNITY`.
 */
export function createCommunity(client: ApiClient, body: CreateCommunityBody): Promise<CreatedCommunity> {
  return client.request('/community', { method: 'POST', body: { name: body.name.trim(), description: body.description.trim() }, schema: createdCommunitySchema });
}

/** GET /channels/{id}: channel row with its latest messages. Takes the **numeric** channel id. */
export function getChannel(client: ApiClient, channelId: string): Promise<ChannelWithMessages | null> {
  return client.request(`/channels/${enc(channelId)}`, { schema: channelWithMessagesSchema.nullable() });
}

/**
 * GET /messages/{channelId}?lastId=: one page of messages, newest first. Takes the **numeric** channel id;
 * pass the id of the oldest message already loaded as `lastId` to get the page before it.
 */
export function getChannelMessages(client: ApiClient, channelId: string, lastId?: string): Promise<ChannelMessage[]> {
  const query = lastId ? `?lastId=${enc(lastId)}` : '';
  return client.request(`/messages/${enc(channelId)}${query}`, { schema: z.array(channelMessageSchema) });
}

export interface SendChannelMessageBody {
  /** The community **uuid** (the route connects `community: { uuid }`). */
  communityUuid: string;
  text: string;
}

/** POST /messages/{channelUuid}: sends a message. Takes the channel **uuid**. Fans out over Ably. */
export function sendChannelMessage(client: ApiClient, channelUuid: string, body: SendChannelMessageBody): Promise<ChannelMessage> {
  return client.request(`/messages/${enc(channelUuid)}`, { method: 'POST', body: { communityId: body.communityUuid, text: body.text }, schema: channelMessageSchema });
}

/** PATCH /messages/{messageUuid}: edits the caller's own message. */
export function editChannelMessage(client: ApiClient, messageUuid: string, text: string): Promise<ChannelMessage> {
  return client.request(`/messages/${enc(messageUuid)}`, { method: 'PATCH', body: { text }, schema: channelMessageSchema });
}

/** DELETE /messages/{messageUuid}: deletes the caller's own message. */
export async function deleteChannelMessage(client: ApiClient, messageUuid: string): Promise<void> {
  await client.request(`/messages/${enc(messageUuid)}`, { method: 'DELETE' });
}

/** POST /realtime/token: an Ably TokenRequest for the signed-in user. Never log the result. */
export function getRealtimeToken(client: ApiClient): Promise<RealtimeTokenRequest> {
  return client.request('/realtime/token', { method: 'POST', schema: realtimeTokenRequestSchema });
}
