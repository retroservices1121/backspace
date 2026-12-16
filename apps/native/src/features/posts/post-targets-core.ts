// Pure composer audience rules. No React Native, Expo or workspace imports, so it compiles on its own
// for `node --test` (see tsconfig.test.json).

/** Prisma `Permissions`, lowest to highest (packages/db/prisma/schema.prisma). */
const PERMISSION_ORDER = ['BLOCKED', 'EVERYONE', 'MEMBER', 'SUBSCRIBER', 'MODERATOR', 'ADMIN', 'OWNER'] as const;

function rank(permission: string | undefined, fallback: (typeof PERMISSION_ORDER)[number]): number {
  const index = PERMISSION_ORDER.indexOf((permission ?? fallback) as (typeof PERMISSION_ORDER)[number]);
  return index === -1 ? PERMISSION_ORDER.indexOf(fallback) : index;
}

export interface MembershipLike {
  role?: string;
  community: {
    id: string;
    name: string;
    /** Community.ownerId (BigInt serialised as a string or number by the server). */
    ownerId?: string | number | null;
    archived?: boolean | null;
    archivedAt?: string | null;
    channels: { id: string; name: string; type?: string; readPermission?: string; writePermission?: string }[];
  };
}

export interface ChannelTarget {
  communityId: string;
  communityName: string;
  channelId: string;
  channelName: string;
}

/**
 * The person's effective role, like the server's `getChannelAccess`: only `Community.ownerId` proves
 * ownership, so a legacy OWNER member row that doesn't match it grants nothing (null).
 */
function effectiveRole(membership: MembershipLike, viewerId: string | null | undefined): number | null {
  const ownerId = membership.community.ownerId;
  if (viewerId != null && ownerId != null && String(ownerId) === String(viewerId)) return rank('OWNER', 'OWNER');
  if (membership.role === 'OWNER') return null;
  return rank(membership.role, 'MEMBER');
}

/**
 * Channels the person may post to, like web `selectPostableCommunities`: every channel whose write
 * permission is at or below their role in that community. Blocked members, stale OWNER rows and archived
 * communities get none. Ordered by community, then channel, as the memberships arrive.
 */
export function postableTargets(memberships: readonly MembershipLike[], viewerId: string | null | undefined): ChannelTarget[] {
  const out: ChannelTarget[] = [];
  for (const membership of memberships) {
    const { community } = membership;
    if (community.archivedAt != null || community.archived) continue;
    const role = effectiveRole(membership, viewerId);
    if (role === null) continue;
    if (role <= rank('BLOCKED', 'BLOCKED')) continue;
    for (const channel of community.channels) {
      if (channel.type === 'DISCUSSION' || channel.type === 'LIVESTREAM') continue;
      if (rank(channel.readPermission, 'EVERYONE') > role) continue;
      if (rank(channel.writePermission, 'MEMBER') > role) continue;
      out.push({ communityId: community.id, communityName: community.name, channelId: channel.id, channelName: channel.name });
    }
  }
  return out;
}

/** Web's composer limit (apps/web/src/components/CreatePost/Composer.tsx MAX_LEN). */
export const POST_MAX_LENGTH = 12_000;
/** Web shows the remaining-characters counter once fewer than this many are left. */
export const POST_COUNTER_THRESHOLD = 200;

/** Whether the composer can submit: some text or an image, and within the limit. */
export function canSubmitPost(text: string, hasMedia: boolean): boolean {
  return (text.trim().length > 0 || hasMedia) && text.length <= POST_MAX_LENGTH;
}
