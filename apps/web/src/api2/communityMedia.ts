import { MediaUse, Permissions } from '@prisma/client';

import { parseBigIntId } from './access';
import { callerCommunityRole } from './roomAdmin';

export function communityMediaRelation(type: MediaUse) {
  if (type === MediaUse.COMMUNITY_AVATAR) return 'avatarCommunity';
  if (type === MediaUse.COMMUNITY_BANNER) return 'bannerCommunity';
}

/**
 * The community id when the caller may edit the community (its details and media): the authoritative
 * owner (Community.ownerId) or an exact ADMIN membership. A legacy OWNER membership row grants nothing.
 */
export async function authorizedCommunityMediaId(authId: string, id: unknown) {
  if (typeof id !== 'string') return null;
  const communityId = parseBigIntId(id);
  if (communityId === null || communityId < BigInt(1)) return null;
  const role = await callerCommunityRole(authId, communityId);
  return role === Permissions.OWNER || role === Permissions.ADMIN ? communityId : null;
}
