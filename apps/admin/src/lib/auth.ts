import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { PlatformUserType, prisma } from '@backspace/db';
import { remoteJwks, verifyAccessToken } from '@backspace/auth';
import { ACCESS_COOKIE, authJwksUrl } from './session';

/**
 * Admin role gate for server components / API routes.
 *
 * Resolves the caller from a Backspace access token (the admin session
 * cookie, or an Authorization: Bearer header), verified against the public
 * JWKS of the web API (AUTH_JWKS_URL), checks that its session has not
 * been revoked, then requires a sufficient platformPermission on the User
 * row. Returns the User on success, throws 'UNAUTHORIZED' / 'FORBIDDEN'.
 *
 * Two lines of defence: a valid Backspace session is the first, the
 * platformPermission row in Postgres the second. A normal user's token is
 * useless here without an admin role.
 */
const ADMIN_ROLES: PlatformUserType[] = [
  PlatformUserType.MODERATOR,
  PlatformUserType.ELEVATED,
  PlatformUserType.ADMIN,
];

function presentedToken(): string | null {
  const auth = headers().get('authorization');
  if (auth?.startsWith('Bearer ')) return auth.slice(7);
  return cookies().get(ACCESS_COOKIE)?.value || null;
}

export async function requireAdmin() {
  const token = presentedToken();
  if (!token) throw new Error('UNAUTHORIZED');

  let claims: { sub: string; sid: string };
  try {
    claims = await verifyAccessToken(token, remoteJwks(authJwksUrl()));
  } catch {
    throw new Error('UNAUTHORIZED');
  }
  const live = await prisma.authSession.findFirst({
    where: { familyId: claims.sid, principalId: claims.sub, revokedAt: null, principal: { disabledAt: null } },
    select: { id: true },
  });
  if (!live) throw new Error('UNAUTHORIZED');

  // `sub` is the auth subject, which is what User.authId stores.
  const user = await prisma.user.findUnique({ where: { authId: claims.sub } });
  if (!user) throw new Error('UNAUTHORIZED');
  if (!ADMIN_ROLES.includes(user.platformPermission)) throw new Error('FORBIDDEN');

  return user;
}

/** For pages: signed-out callers go to /login; non-admins see a 403 message. */
export async function requireAdminPage() {
  try {
    return await requireAdmin();
  } catch (error) {
    if ((error as Error).message === 'UNAUTHORIZED') redirect('/login');
    throw error;
  }
}
