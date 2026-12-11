import { z } from 'zod';

/** Body of POST /api/user, shaped like the web onboarding client (apps/web/src/hooks/useOnboarding.ts). */
export interface CreateUserBody {
  username: string;
  /** Display name. */
  name: string;
  /** Privy user id (DID). */
  authId: string;
  uuid: string;
}

/**
 * Body of POST /api/private. `lastName` may be empty (the Prisma column has a default). The route
 * requires a session and always attaches the row to the caller; `user` is kept for web parity. Native
 * onboarding always sends the date of birth.
 */
export interface CreatePrivateBody {
  user: { connect: { authId: string } };
  firstName: string;
  lastName: string;
  email?: string;
  dobYear?: number;
  /** 1–12. */
  dobMonth?: number;
  dobDay?: number;
}

/** Body of PATCH /api/private: only the keys sent are written, always to the caller's own row. */
export interface UpdatePrivateBody {
  firstName?: string;
  lastName?: string;
  phone?: string;
  dobYear?: number;
  /** 1–12. */
  dobMonth?: number;
  dobDay?: number;
}

/** Body of PATCH /api/user: only the keys sent are written, always to the caller's own row. */
export interface UpdateUserBody {
  username?: string;
  name?: string;
}

/** A calendar date with a 1-based month, like web's `SimpleDate`. */
export interface SimpleDate {
  year: number;
  month: number;
  day: number;
}

/** Body of POST /api/userstate. */
export interface CreateUserStateBody {
  user: { connect: { authId: string } };
  onboarded: boolean;
}

/** Body of PATCH /api/userstate: always the caller's own row. */
export interface UpdateUserStateBody {
  onboarded: boolean;
}
