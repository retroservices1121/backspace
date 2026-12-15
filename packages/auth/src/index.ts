// @backspace/auth — Backspace's own sign-in (server-side, Node only).
//
// Apple, Google and emailed one-time codes; ES256 access tokens with
// rotating refresh tokens. Storage is behind small store interfaces so the
// logic is testable without a database; apps/web implements them with
// Prisma (apps/web/src/lib/auth/store.ts).

export * from './errors';
export * from './keys';
export * from './access-token';
export * from './sessions';
export * from './otp';
export * from './linking';
export * from './email';
export * from './providers/social';
export * from './providers/apple';
export * from './providers/google';
export * from './request';
