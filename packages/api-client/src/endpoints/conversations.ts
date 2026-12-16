import type { ApiClient } from '../client';
import { isApiError } from '../errors';
import {
  type Conversation,
  type ConversationRow,
  conversationListSchema,
  conversationRowSchema,
  conversationSchema,
  type DirectMessage,
  directMessageSchema,
  type DmUser,
  leftConversationSchema,
  selfConversationsSchema,
  userSearchResultsSchema,
} from '../schemas/conversation';

/**
 * DM endpoints (apps/web/src/pages/api/conversation/**). The server always takes the author and
 * membership from the bearer token; ids in the path are only the target.
 */

const path = (conversationId: string) => `/conversation/${encodeURIComponent(conversationId)}`;

/**
 * The caller's conversations, each with members and its latest message. Uses GET /conversation; servers
 * that predate it answer that route with a non-JSON "Not implemented" body, so fall back to the
 * `conversations` of GET /user/self (members only, no message preview).
 */
export async function getConversations(client: ApiClient): Promise<Conversation[]> {
  try {
    return await client.request('/conversation', { schema: conversationListSchema });
  } catch (error) {
    if (!isApiError(error) || error.status === 401 || error.status === 0) throw error;
    const self = await client.request('/user/self', { schema: selfConversationsSchema });
    return self?.conversations ?? [];
  }
}

/** GET /conversation/{id}?lastId=: members plus a page of messages (newest first) older than `lastId`. */
export function getConversation(client: ApiClient, conversationId: string, lastId?: string): Promise<Conversation> {
  const query = lastId ? `?lastId=${encodeURIComponent(lastId)}` : '';
  return client.request(`${path(conversationId)}${query}`, { schema: conversationSchema });
}

/** POST /conversation: a new conversation whose only member is the caller. */
export function createConversation(client: ApiClient): Promise<ConversationRow> {
  return client.request('/conversation', { method: 'POST', body: {}, schema: conversationRowSchema });
}

/** PUT /conversation/{id}/member: adds a user by username. Only members may add people. */
export function addConversationMember(client: ApiClient, conversationId: string, username: string): Promise<ConversationRow> {
  return client.request(`${path(conversationId)}/member`, { method: 'PUT', body: { username }, schema: conversationRowSchema });
}

/** POST /conversation/{id}: sends a DM as the caller. `text` is what web sends (Slate JSON or plain). */
export function sendDirectMessage(client: ApiClient, conversationId: string, text: string): Promise<DirectMessage> {
  return client.request(path(conversationId), { method: 'POST', body: { text }, schema: directMessageSchema });
}

/** PATCH /conversation/{id}/{msgId}: edits the caller's own message. */
export function editDirectMessage(client: ApiClient, conversationId: string, messageId: string, text: string): Promise<DirectMessage> {
  return client.request(`${path(conversationId)}/${encodeURIComponent(messageId)}`, { method: 'PATCH', body: { text }, schema: directMessageSchema });
}

/** DELETE /conversation/{id}/{msgId}: deletes the caller's own message. */
export function deleteDirectMessage(client: ApiClient, conversationId: string, messageId: string): Promise<DirectMessage> {
  return client.request(`${path(conversationId)}/${encodeURIComponent(messageId)}`, { method: 'DELETE', schema: directMessageSchema });
}

/** DELETE /conversation/{id}: leaves the conversation (the server deletes it when the last member leaves). */
export function leaveConversation(client: ApiClient, conversationId: string): Promise<{ id: string }> {
  return client.request(path(conversationId), { method: 'DELETE', schema: leftConversationSchema });
}

/** GET /search/users/{q}: prefix match on username or display name (max 25). Blank queries skip the call. */
export async function searchUsers(client: ApiClient, query: string): Promise<DmUser[]> {
  const q = query.trim();
  if (!q) return [];
  return client.request(`/search/users/${encodeURIComponent(q)}`, { schema: userSearchResultsSchema });
}
