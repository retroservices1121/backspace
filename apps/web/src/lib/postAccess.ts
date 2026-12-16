import { Permissions, Prisma } from '@prisma/client';
import { publicPostInclude, publicUserSelect, redactPostAccuracy } from '../api2/publicSelects';
import { hasPermission } from './role';

// Resolve roles against the channel's own community, never a supplied community ID.
// Same rules as api2/access getChannelAccess: only Community.ownerId proves
// ownership (owners read every channel, with or without a Member row), and
// legacy OWNER member rows grant nothing. Everyone else needs a non-OWNER,
// non-BLOCKED membership whose role reaches the channel's readPermission;
// EVERYONE channels stay readable unless the caller is BLOCKED there.
export function readablePost(authId: string): Prisma.PostWhereInput {
  const user = { authId };
  // OWNER-only channels are covered by the owner branch alone.
  const memberRoles = Object.values(Permissions)
    .filter(role => role !== Permissions.BLOCKED && role !== Permissions.OWNER);
  const readPermissions = [Permissions.EVERYONE, ...memberRoles];
  return {
    OR: [
      { messageId: null, profileId: { not: null } },
      { message: { channel: { community: { archivedAt: null, owner: user } } } },
      ...readPermissions.map(readPermission => ({
        message: { channel: {
          readPermission,
          community: { archivedAt: null, members: readPermission === Permissions.EVERYONE
            ? { none: { user, role: Permissions.BLOCKED } }
            : { some: { user, role: { in: memberRoles.filter(role => hasPermission(role, readPermission)) } } },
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
