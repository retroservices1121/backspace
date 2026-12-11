import { MediaUse, Permissions } from '@prisma/client';
import { hasPermission } from '@src/lib/role';

import prisma from './prisma';

export function communityMediaRelation(type: MediaUse) {
  if (type === MediaUse.COMMUNITY_AVATAR) return 'avatarCommunity';
  if (type === MediaUse.COMMUNITY_BANNER) return 'bannerCommunity';
}

export async function authorizedCommunityMediaId(authId: string, id: unknown) {
  if (typeof id !== 'string' || !/^[1-9]\d{0,18}$/.test(id)) return null;

  const communityId = BigInt(id);
  if (communityId > BigInt('9223372036854775807')) return null;

  const community = await prisma.community.findUnique({
    where: { id: communityId },
    select: {
      owner: { select: { authId: true } },
      members: { where: { user: { authId } }, select: { role: true } },
    },
  });
  if (community && (community.owner.authId === authId ||
    hasPermission(community.members[0]?.role, Permissions.MODERATOR))) {
    return communityId;
  }
  return null;
}
