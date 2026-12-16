import { type Media, mediaSchema, type Membership, parseMemberships, type SelfResponse } from '@backspace/api-client';
import { useMemo } from 'react';
import { useMe } from '@/hooks/use-me';

/** The signed-in person as the social screens need it, derived from the cached GET /user/self. */
export interface Viewer {
  id: string | null;
  uuid: string;
  username: string;
  name: string;
  avatar: Media | null;
  memberships: Membership[];
  followerCount: number;
  followingCount: number;
}

function count(value: unknown): number {
  return Array.isArray(value) ? value.length : 0;
}

export function toViewer(self: SelfResponse | undefined): Viewer | null {
  if (!self) return null;
  const avatar = mediaSchema.safeParse(self.avatar);
  return {
    id: self.id ?? null,
    uuid: self.uuid,
    username: self.username,
    name: self.name,
    avatar: avatar.success ? avatar.data : null,
    memberships: parseMemberships(self),
    followerCount: count(self.followers),
    followingCount: count(self.following),
  };
}

/** Null until /user/self has loaded (the auth gate only shows social screens once it has). */
export function useViewer(): Viewer | null {
  const me = useMe();
  return useMemo(() => toViewer(me.data), [me.data]);
}
