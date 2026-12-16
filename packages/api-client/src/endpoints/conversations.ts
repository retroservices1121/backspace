import type { ApiClient } from '../client';
import { ApiError } from '../errors';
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
 * that predate it answer that route with 200 and a non-JSON "Not implemented" body, and only then do we
 * fall back to the `conversations` of GET /user/self (members only, no message preview). Any other
 * failure (HTTP errors, malformed JSON lists) is surfaced instead of being masked by the fallback.
 */
export async function getConversations(client: ApiClient): Promise<Conversation[]> {
  const raw = await client.request<unknown>('/conversation');
  if (isLegacyListResponse(raw)) {
    const self = await client.request('/user/self', { schema: selfConversationsSchema });
    return self?.conversations ?? [];
  }
  const parsed = conversationListSchema.safeParse(raw);
  if (!parsed.success) throw new ApiError(200, 'Unexpected response from the server.', 'invalid_response');
  return parsed.data;
}

/** The legacy list route sends plain text, which the client parses as `undefined` (no JSON body). */
function isLegacyListResponse(raw: unknown): boolean {
  return raw === undefined;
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

/**
 * PUT /conversation/{id}/member: adds the picked account. Only members may add people. The server
 * connects by `userId` and rejects (409) if that account no longer has `username`, so a reassigned
 * username can never let a different account into the conversation.
 */
export function addConversationMember(client: ApiClient, conversationId: string, user: { id: string; username: string }): Promise<ConversationRow> {
  return client.request(`${path(conversationId)}/member`, {
    method: 'PUT',
    body: { username: user.username, userId: user.id },
    schema: conversationRowSchema,
  });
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
