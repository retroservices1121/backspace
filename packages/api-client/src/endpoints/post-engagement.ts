import type { ApiClient } from '../client';
import {
  type PostToggle,
  postToggleSchema,
  type ProfilePost,
  profilePostOrNullSchema,
  type ProfileReply,
  profileReplyListSchema,
  profileReplySchema,
} from '../schemas/profile';

/**
 * Post engagement and thread calls used by profile post rows and the post thread screen (phase d).
 * Every call acts as the signed-in caller; the server never takes a user id from the client here.
 */

/** GET /post?uuid=: the post with the viewer's like/repost/bookmark rows, or null if missing or hidden. */
export function getPostByUuid(client: ApiClient, uuid: string): Promise<ProfilePost | null> {
  return client.request(`/post?uuid=${encodeURIComponent(uuid)}`, { schema: profilePostOrNullSchema });
}

/** PUT /like: like or unlike a post as the caller. */
export async function setPostLiked(client: ApiClient, postId: string, liked: boolean): Promise<void> {
  await client.request('/like', { method: 'PUT', body: { postId, like: liked } });
}

/** POST (on) or DELETE (off) /post/{id}/repost. */
export function setPostReposted(client: ApiClient, postId: string, reposted: boolean): Promise<PostToggle> {
  return client.request(`/post/${encodeURIComponent(postId)}/repost`, { method: reposted ? 'POST' : 'DELETE', schema: postToggleSchema });
}

/** POST (on) or DELETE (off) /post/{id}/bookmark. */
export function setPostBookmarked(client: ApiClient, postId: string, bookmarked: boolean): Promise<PostToggle> {
  return client.request(`/post/${encodeURIComponent(postId)}/bookmark`, { method: bookmarked ? 'POST' : 'DELETE', schema: postToggleSchema });
}

/** GET /comments?postId=: replies on a post, oldest first. */
export function getPostReplies(client: ApiClient, postId: string): Promise<ProfileReply[]> {
  return client.request(`/comments?postId=${encodeURIComponent(postId)}`, { schema: profileReplyListSchema });
}

/** POST /comment: reply to a post as the caller. */
export function createPostReply(client: ApiClient, input: { postId: string; text: string }): Promise<ProfileReply> {
  return client.request('/comment', { method: 'POST', body: input, schema: profileReplySchema });
}
