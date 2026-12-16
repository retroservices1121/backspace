import { Permissions, Prisma } from '@prisma/client';
import { publicPostInclude, publicUserSelect, redactPostAccuracy } from '../api2/publicSelects';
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

// Public field subsets come from api2/publicSelects so every route shares
// one definition (never authId, legacyAuthId, wallets, email or DOB).
export const publicUser = { select: publicUserSelect } as const;

export function postInclude(authId: string) {
  const mine = { where: { user: { authId } } };
  return {
    ...publicPostInclude,
    likes: mine, reposts: mine, bookmarks: mine,
  } as const;
}

export function publicPost<T extends { author: { publicAccuracy: boolean; accuracy: unknown } }>(post: T) {
  redactPostAccuracy(post);
  return { ...post, canRead: true };
}
