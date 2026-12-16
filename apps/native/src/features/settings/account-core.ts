// Pure account-details rules (web `components/Settings/AccountForm.tsx` + `pages/settings/account.tsx`).
// No React Native, Expo or workspace imports, so it compiles on its own for `node --test`.
import { type CalendarDate, validateDateOfBirth } from '../../lib/onboarding-core';

/** Web's Yup rules for first and last name: optional, but 2–50 characters once typed. */
export const PERSONAL_NAME_MIN = 2;
export const PERSONAL_NAME_MAX = 50;

export interface AccountDraft {
  username: string;
  firstName: string;
  lastName: string;
  /** null = leave the saved date of birth unchanged (web never pre-fills it either). */
  dateOfBirth: CalendarDate | null;
}

export interface AccountErrors {
  firstName?: string;
  lastName?: string;
  dateOfBirth?: string;
}

/** Body pieces for PATCH /private and PATCH /user; only changed fields are included. */
export interface AccountUpdates {
  user: { username?: string };
  private: { firstName?: string; lastName?: string; dobYear?: number; dobMonth?: number; dobDay?: number };
}

/** First/last name from the `private` relation of GET /user/self (unknown shape, so read defensively). */
export function privateNames(privateRow: unknown): { firstName: string; lastName: string } {
  const row = typeof privateRow === 'object' && privateRow !== null ? (privateRow as Record<string, unknown>) : {};
  return {
    firstName: typeof row.firstName === 'string' ? row.firstName : '',
    lastName: typeof row.lastName === 'string' ? row.lastName : '',
  };
}

export function personalNameError(value: string): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length < PERSONAL_NAME_MIN) return `At least ${PERSONAL_NAME_MIN} characters.`;
  if (trimmed.length > PERSONAL_NAME_MAX) return `At most ${PERSONAL_NAME_MAX} characters.`;
  return undefined;
}

/** Field errors for the non-username fields (the username is checked with @backspace/usernames). */
export function validateAccountDraft(draft: AccountDraft, now: Date = new Date()): AccountErrors {
  const errors: AccountErrors = {};
  const first = personalNameError(draft.firstName);
  if (first) errors.firstName = first;
  const last = personalNameError(draft.lastName);
  if (last) errors.lastName = last;
  if (draft.dateOfBirth) {
    const dob = validateDateOfBirth(draft.dateOfBirth, now);
    if (dob) errors.dateOfBirth = dob;
  }
  return errors;
}

/**
 * What to send. Like web, blank names are "no change" (never cleared); the username is compared
 * case-insensitively after normalising (`normalizedUsername` is the validated, lowercased form).
 */
export function accountUpdates(initial: Omit<AccountDraft, 'dateOfBirth'>, draft: AccountDraft, normalizedUsername: string | null): AccountUpdates {
  const updates: AccountUpdates = { user: {}, private: {} };
  if (normalizedUsername && normalizedUsername !== initial.username.trim().toLowerCase()) updates.user.username = normalizedUsername;
  const first = draft.firstName.trim();
  if (first && first !== initial.firstName.trim()) updates.private.firstName = first;
  const last = draft.lastName.trim();
  if (last && last !== initial.lastName.trim()) updates.private.lastName = last;
  if (draft.dateOfBirth) {
    updates.private.dobYear = draft.dateOfBirth.year;
    updates.private.dobMonth = draft.dateOfBirth.month;
    updates.private.dobDay = draft.dateOfBirth.day;
  }
  return updates;
}

export function hasAccountUpdates(updates: AccountUpdates): boolean {
  return Object.keys(updates.user).length > 0 || Object.keys(updates.private).length > 0;
}
