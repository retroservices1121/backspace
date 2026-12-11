// Pure onboarding rules shared by the auth gate and the onboarding screen. No Expo / React Native /
// workspace imports, so it compiles on its own for `node --test` (see tsconfig.test.json).

/** A write still needed to finish onboarding. Mirrors `OnboardingFollowUp` in `@backspace/api-client`. */
export type OnboardingStep = 'media' | 'profile' | 'private' | 'dateOfBirth' | 'userstate';

/** The parts of the GET /user/self row that decide whether onboarding is finished. */
export interface OnboardingProfile {
  username: string;
  name: string;
  avatar?: unknown;
  private?: unknown;
  hasDateOfBirth?: boolean;
  state?: { onboarded?: boolean } | null;
}

/**
 * Resolve account ownership before exposing new-account onboarding. A failed claim can
 * still have committed, so reload even on failure. Only a definitive miss permits creation.
 */
export async function resolveOnboardingProfile<Profile>(
  getSelf: () => Promise<Profile | null>,
  claimAccount: () => Promise<{ claimed: boolean; reason?: string }>,
): Promise<Profile | null> {
  const self = await getSelf();
  if (self !== null) return self;

  const claim = await claimAccount().catch(() => undefined);
  const reloaded = await getSelf();
  if (reloaded !== null) return reloaded;
  if (claim?.claimed === false && (claim.reason === 'no_match' || claim.reason === 'no_email')) return null;
  throw new Error('We couldn’t confirm your account. Try again.');
}

/** A calendar date with a 1-based month. */
export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

/**
 * Steps whose failure keeps the person on onboarding: all of them. `userstate` (UserState.onboarded) is
 * required too, because web keeps redirecting an account without it to onboarding.
 */
export const REQUIRED_STEPS: readonly OnboardingStep[] = ['media', 'profile', 'private', 'dateOfBirth', 'userstate'];

/** Oldest accepted birth year, counted back from the current year (the picker shows the same range). */
export const DATE_OF_BIRTH_MAX_AGE_YEARS = 121;

/** Oldest birth year the server accepts (apps/web/src/lib/dateOfBirth.ts DOB_MIN_YEAR). */
export const DATE_OF_BIRTH_MIN_YEAR = 1900;

/** Days kept between local today and the latest date of birth offered (see `latestDateOfBirth`). */
export const DATE_OF_BIRTH_MARGIN_DAYS = 2;

/**
 * The latest date of birth the app offers or sends: the day before local yesterday. The server requires a
 * date strictly before the current UTC date, and a local date is at most one day ahead of UTC, so this is
 * accepted in every timezone (same rule as web `latestClientDateOfBirth`).
 */
export function latestDateOfBirth(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - DATE_OF_BIRTH_MARGIN_DAYS);
}

function present(value: unknown): boolean {
  return value !== null && value !== undefined;
}

/**
 * The writes an existing User row still needs, in the order they run: the avatar, a missing username or
 * display name, the private row (with date of birth) or just the date of birth, and the onboarded flag.
 */
export function onboardingStepsFor(profile: OnboardingProfile): OnboardingStep[] {
  const steps: OnboardingStep[] = [];
  if (!present(profile.avatar)) steps.push('media');
  if (!profile.username.trim() || !profile.name.trim()) steps.push('profile');
  if (!present(profile.private)) steps.push('private');
  else if (profile.hasDateOfBirth !== true) steps.push('dateOfBirth');
  if (!profile.state?.onboarded) steps.push('userstate');
  return steps;
}

/** Onboarding is complete once the avatar, username, display name, date of birth and onboarded flag are all saved. */
export function isOnboardingComplete(profile: OnboardingProfile): boolean {
  return !onboardingStepsFor(profile).some((step) => REQUIRED_STEPS.includes(step));
}

/** True when any of `steps` must succeed before the person can leave onboarding. */
export function hasRequiredStep(steps: readonly OnboardingStep[]): boolean {
  return steps.some((step) => REQUIRED_STEPS.includes(step));
}

/**
 * What to do next, given the profile reloaded from GET /user/self: `undefined` when it could not be
 * loaded, `null` when the caller has no User row. A write can commit even though its response is lost
 * (network error, timeout, 5xx), so only a freshly reloaded profile says which writes are still missing:
 * - `done`: every required detail, including the onboarded flag, is saved; leave onboarding.
 * - `write`: run exactly these steps (required ones are always included), nothing that is already saved.
 * - `create`: no User row exists. Callers must resolve the legacy claim before POST /user.
 * - `reload`: the profile could not be loaded. Write nothing (repeating a committed write would fail or
 *   duplicate it); try reloading again first.
 */
export type OnboardingRetryPlan =
  | { action: 'done' }
  | { action: 'write'; steps: OnboardingStep[] }
  | { action: 'create' }
  | { action: 'reload' };

export function planOnboardingRetry(reloaded: OnboardingProfile | null | undefined): OnboardingRetryPlan {
  if (reloaded === undefined) return { action: 'reload' };
  if (reloaded === null) return { action: 'create' };
  if (isOnboardingComplete(reloaded)) return { action: 'done' };
  return { action: 'write', steps: onboardingStepsFor(reloaded) };
}

function statusOf(error: unknown): unknown {
  return typeof error === 'object' && error !== null ? (error as { status?: unknown }).status : undefined;
}

/**
 * Whether a failed POST /user may still have created the row: no HTTP answer (network error / timeout,
 * status 0 or none), a 5xx, or a 409 that may be this account's own row from a request whose response was
 * lost. The profile must be reloaded before retrying (see `planOnboardingRetry`).
 */
export function createFailureMayHaveCommitted(error: unknown): boolean {
  const status = statusOf(error);
  if (typeof status !== 'number' || status === 0) return true;
  return status >= 500 || status === 409;
}

/**
 * What to do after POST /user failed, given `reloaded` (GET /user/self after the failure: `undefined` when
 * it could not be loaded or was not attempted, `null` when the caller has no User row):
 * - `failed`: the server definitely refused it, or the reload shows no row; show the error.
 * - `reload`: it may have committed and the reload failed. Creation is unresolved: the next attempt must
 *   reload first and may only POST /user again once a reload shows no row.
 * - `done` / `write`: the row exists (lost response, or a 409 for this account's own row); finish it.
 */
export function planAfterCreateFailure(error: unknown, reloaded: OnboardingProfile | null | undefined): Exclude<OnboardingRetryPlan, { action: 'create' }> | { action: 'failed' } {
  if (!createFailureMayHaveCommitted(error)) return { action: 'failed' };
  const plan = planOnboardingRetry(reloaded);
  return plan.action === 'create' ? { action: 'failed' } : plan;
}

/**
 * Validates a required date of birth: a real calendar date, no later than `latestDateOfBirth` (so never
 * today or yesterday local), in or after `DATE_OF_BIRTH_MIN_YEAR` but not 1900-01-01 (the server treats
 * that column default as "not provided"), and no more than `DATE_OF_BIRTH_MAX_AGE_YEARS` years back.
 * Returns an error message, or null when valid.
 */
export function validateDateOfBirth(value: CalendarDate | null | undefined, now: Date = new Date()): string | null {
  if (!value) return 'Add your date of birth.';
  const { year, month, day } = value;
  if (![year, month, day].every(Number.isInteger)) return 'Enter a valid date of birth.';
  const date = new Date(year, month - 1, day);
  // Rejects 31 February, month 13 and the like, which Date silently rolls over.
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return 'Enter a valid date of birth.';
  if (date > latestDateOfBirth(now)) return 'Your date of birth must be in the past.';
  if (year < DATE_OF_BIRTH_MIN_YEAR || (year === DATE_OF_BIRTH_MIN_YEAR && month === 1 && day === 1)) return 'Enter a valid date of birth.';
  if (year < now.getFullYear() - DATE_OF_BIRTH_MAX_AGE_YEARS) return 'Enter a valid date of birth.';
  return null;
}

/** Copy shown when the server refuses to create the account (POST /user answers 403). */
export const ACCOUNT_UNAVAILABLE_MESSAGE = 'We can’t finish setting up this account yet. Please contact support at backspace.to.';

/** Copy shown when POST /user answers 409 (the handle is held for someone else). */
export const USERNAME_UNAVAILABLE_MESSAGE = 'That username isn’t available. Try another.';

/**
 * Message for a failed POST /user. Access refusals (403) and held handles (409) get neutral copy rather
 * than the server's text; everything else shows the error's own message.
 */
export function createProfileErrorMessage(error: unknown): string {
  const status = statusOf(error);
  if (status === 403) return ACCOUNT_UNAVAILABLE_MESSAGE;
  if (status === 409) return USERNAME_UNAVAILABLE_MESSAGE;
  return error instanceof Error && error.message ? error.message : 'Something went wrong. Try again.';
}
