// Whitelist for POST /api/user (account creation). Kept out of the route so
// it can be unit-tested.

import type { Prisma } from '@prisma/client';

// Body of POST /api/user. Only these keys are read; everything else in the
// body (authId, platformPermission, verified, legacyAuthId, ids, relations,
// …) is ignored. authId always comes from the verified session.
export type CreateUserBody = {
  username: string;
  /** Display name. */
  name: string;
  bio?: string;
};

const MAX_NAME = 100;
const MAX_BIO = 500;

/** Whitelisted create input, or an error message. */
export function parseCreateUserBody(body: unknown, authId: string): Prisma.UserCreateInput | { error: string } {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const username = typeof b.username === 'string' ? b.username.trim() : '';
  const name = typeof b.name === 'string' ? b.name.trim() : '';
  if (!username || username.length > 64) return { error: 'Pick a username.' };
  if (!name || name.length > MAX_NAME) return { error: 'Add a display name.' };
  const data: Prisma.UserCreateInput = { authId, username, name };
  if (typeof b.bio === 'string') data.bio = b.bio.slice(0, MAX_BIO);
  return data;
}
