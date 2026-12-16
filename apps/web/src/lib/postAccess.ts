import { Permissions, Prisma } from '@prisma/client';
import { Post } from '../types/prisma';
import { hasPermission } from './role';

// Resolve roles against the channel's own community, never a supplied community ID.
export function readablePost(authId: string): Prisma.PostWhereInput {
  const roles = Object.values(Permissions).filter(role => role !== Permissions.BLOCKED);
  const user = { authId };
  return {
    OR: [
      { messageId: null, profileId: { not: null } },
      ...roles.map(readPermission => ({
        message: { channel: {
          readPermission,
          community: { archivedAt: null, members: readPermission === Permissions.EVERYONE
            ? { none: { user, role: Permissions.BLOCKED } }
            : { some: { user, role: { in: roles.filter(role => hasPermission(role, readPermission)) } } },
          },
        } },
      })),
    ],
  };
}

export const publicUser = {
  select: {
    id: true, uuid: true, username: true, name: true, verified: true,
    accountType: true, createdAt: true, avatar: true,
  },
} as const;

export function postInclude(authId: string) {
  const mine = { where: { user: { authId } } };
  return {
    ...Post.include,
    author: { select: { ...publicUser.select, publicAccuracy: true, accuracy: Post.include.author.include.accuracy } },
    profile: publicUser,
    message: { include: { community: true, channel: true, author: publicUser } },
    likes: mine, reposts: mine, bookmarks: mine,
  } as const;
}

export function publicPost<T extends { author: { publicAccuracy: boolean; accuracy: unknown } }>(post: T) {
  if (!post.author.publicAccuracy) post.author.accuracy = null;
  return { ...post, canRead: true };
}
