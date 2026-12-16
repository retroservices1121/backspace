import type { ApiClient } from '../client';
import {
  type Comment,
  commentListSchema,
  commentSchema,
  type CreatePostInput,
  type FeedFilter,
  type Post,
  postListSchema,
  postOrNullSchema,
  postSchema,
  type ToggleCount,
  toggleCountSchema,
  type UpdatePostInput,
  viewCountSchema,
} from '../schemas/post';

/** Page size web's feed route uses (apps/web/src/pages/api/posts/feed.ts `take: 20`). */
export const FEED_PAGE_SIZE = 20;

export interface FeedQuery {
  filter: FeedFilter;
  /** Id of the last post already shown; servers without pagination ignore it. */
  before?: string;
  limit?: number;
}

function query(params: Record<string, string | number | undefined>): string {
  const parts = Object.entries(params)
    .filter((entry): entry is [string, string | number] => entry[1] !== undefined && entry[1] !== '')
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return parts.length ? `?${parts.join('&')}` : '';
}

function segment(id: string): string {
  return encodeURIComponent(id);
}

/** GET /posts/feed?filter=&before=&limit=: one page of the home feed. */
export function getFeed(client: ApiClient, { filter, before, limit = FEED_PAGE_SIZE }: FeedQuery): Promise<Post[]> {
  return client.request(`/posts/feed${query({ filter, before, limit })}`, { schema: postListSchema });
}

/** GET /post?uuid= (or ?id=): one post with viewer-scoped likes/reposts/bookmarks, or null. */
export function getPost(client: ApiClient, key: { uuid: string } | { id: string }): Promise<Post | null> {
  const params = 'uuid' in key ? { uuid: key.uuid } : { id: key.id };
  return client.request(`/post${query(params)}`, { schema: postOrNullSchema });
}

/**
 * POST /post, shaped like web's Composer (apps/web/src/components/CreatePost/Composer.tsx): the server
 * reads `community.value.id` and `channel.value.id` when `profile` is false. Text is sent as plain text;
 * the server parses @mentions from it.
 */
export function createPost(client: ApiClient, input: CreatePostInput): Promise<Post> {
  const { target } = input;
  const body = {
    text: input.text,
    title: '',
    commentsEnabled: input.commentsEnabled,
    permissionsRequired: 'EVERYONE',
    tags: [] as string[],
    profile: target.kind === 'profile',
    community: target.kind === 'channel' ? { value: { id: target.communityId } } : undefined,
    channel: target.kind === 'channel' ? { value: { id: target.channelId } } : undefined,
    mediaId: input.mediaId,
    marketId: input.marketId ?? null,
    tokenId: null,
  };
  return client.request('/post', { method: 'POST', body, schema: postSchema });
}

/** PUT /post: edits the caller's own post. */
export function updatePost(client: ApiClient, input: UpdatePostInput): Promise<Post> {
  const body = { id: input.id, text: input.text, commentsEnabled: input.commentsEnabled, marketId: input.marketId ?? null };
  return client.request('/post', { method: 'PUT', body, schema: postSchema });
}

/** DELETE /post?id=: author only. */
export async function deletePost(client: ApiClient, id: string): Promise<void> {
  await client.request(`/post${query({ id })}`, { method: 'DELETE' });
}

export interface SetPostLikeInput {
  postId: string;
  /** The post author's user id (the like row's `postOwner`). */
  authorId: string;
  /** The caller's user id; the server resolves the caller from the session. */
  userId: string;
  like: boolean;
}

/** PUT /like: likes or unlikes a post (web `usePost.setLike`). */
export async function setPostLike(client: ApiClient, input: SetPostLikeInput): Promise<void> {
  await client.request('/like', { method: 'PUT', body: input });
}

/** POST /post/{id}/repost. */
export function repostPost(client: ApiClient, postId: string): Promise<ToggleCount> {
  return client.request(`/post/${segment(postId)}/repost`, { method: 'POST', schema: toggleCountSchema });
}

/** DELETE /post/{id}/repost. */
export function unrepostPost(client: ApiClient, postId: string): Promise<ToggleCount> {
  return client.request(`/post/${segment(postId)}/repost`, { method: 'DELETE', schema: toggleCountSchema });
}

/** POST /post/{id}/bookmark. */
export function bookmarkPost(client: ApiClient, postId: string): Promise<ToggleCount> {
  return client.request(`/post/${segment(postId)}/bookmark`, { method: 'POST', schema: toggleCountSchema });
}

/** DELETE /post/{id}/bookmark. */
export function unbookmarkPost(client: ApiClient, postId: string): Promise<ToggleCount> {
  return client.request(`/post/${segment(postId)}/bookmark`, { method: 'DELETE', schema: toggleCountSchema });
}

/** POST /post/{id}/view: counts a view (not for the author's own posts) and returns the total. */
export async function recordPostView(client: ApiClient, postId: string): Promise<number> {
  const { viewCount } = await client.request(`/post/${segment(postId)}/view`, { method: 'POST', schema: viewCountSchema });
  return viewCount;
}

/** GET /users/me/bookmarks?limit=: the caller's bookmarked posts, newest bookmark first. */
export function getBookmarks(client: ApiClient, limit = 50): Promise<Post[]> {
  return client.request(`/users/me/bookmarks${query({ limit })}`, { schema: postListSchema });
}

/** GET /comments?postId=: a post's replies, oldest first. */
export function getComments(client: ApiClient, postId: string): Promise<Comment[]> {
  return client.request(`/comments${query({ postId })}`, { schema: commentListSchema });
}

/** POST /comment. */
export function createComment(client: ApiClient, input: { postId: string; text: string }): Promise<Comment> {
  return client.request('/comment', { method: 'POST', body: input, schema: commentSchema });
}

/** PATCH /comment?id=: author only. */
export function updateComment(client: ApiClient, id: string, text: string): Promise<Comment> {
  return client.request(`/comment${query({ id })}`, { method: 'PATCH', body: { text }, schema: commentSchema });
}

/** DELETE /comment?id=: author only. */
export async function deleteComment(client: ApiClient, id: string): Promise<void> {
  await client.request(`/comment${query({ id })}`, { method: 'DELETE' });
}

/** POST /comment/{id}/like. */
export function likeComment(client: ApiClient, commentId: string): Promise<ToggleCount> {
  return client.request(`/comment/${segment(commentId)}/like`, { method: 'POST', schema: toggleCountSchema });
}

/** DELETE /comment/{id}/like. */
export function unlikeComment(client: ApiClient, commentId: string): Promise<ToggleCount> {
  return client.request(`/comment/${segment(commentId)}/like`, { method: 'DELETE', schema: toggleCountSchema });
}
