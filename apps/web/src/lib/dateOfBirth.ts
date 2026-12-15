// Date-of-birth rules shared by the /api/private writes (server) and web onboarding (client).
// Pure: no imports, so `node --test scripts/date-of-birth.test.cjs` can load it directly.

/** Oldest accepted birth year. */
export const DOB_MIN_YEAR = 1900;

/** A calendar date with a 1-based month, as stored in the Private dob columns. */
export type DateOfBirth = { year: number; month: number; day: number };

/** Days a client keeps between its local today and the latest date of birth it offers or sends. */
export const CLIENT_DOB_MARGIN_DAYS = 2;

/**
 * Server rule: whether `dob` is a complete, real date of birth: integer parts forming an actual calendar
 * date (no 30 February), year >= DOB_MIN_YEAR, strictly before the current UTC date, and not 1900-01-01
 * (the dob column defaults, which a row created without a date of birth holds).
 */
export function isValidDateOfBirth(dob: Partial<DateOfBirth>, now: Date = new Date()): boolean {
  if (![dob.year, dob.month, dob.day].every(Number.isInteger)) return false;
  const { year, month, day } = dob as DateOfBirth;
  if (year < DOB_MIN_YEAR || (year === DOB_MIN_YEAR && month === 1 && day === 1)) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  // Date.UTC rolls 31 February, month 13 and the like over into a different date.
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return false;
  return date.getTime() < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

/**
 * The latest date of birth a client offers: the day before the user's local yesterday. Local dates run at
 * most one day ahead of UTC, so anything up to this date is before the current UTC date in every timezone.
 */
export function latestClientDateOfBirth(now: Date = new Date()): DateOfBirth {
  const latest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - CLIENT_DOB_MARGIN_DAYS);
  return { year: latest.getFullYear(), month: latest.getMonth() + 1, day: latest.getDate() };
}

/**
 * Client rule: the server rule plus not today or yesterday local (see latestClientDateOfBirth).
 * @return an error message, or null when the date can be sent
 */
export function dateOfBirthError(dob: Partial<DateOfBirth> | null | undefined, now: Date = new Date()): string | null {
  if (!dob) return null;
  if (!isValidDateOfBirth(dob, now)) return 'Enter a real date of birth in the past.';
  const { year, month, day } = dob as DateOfBirth;
  const latest = latestClientDateOfBirth(now);
  const tooLate = Date.UTC(year, month - 1, day) > Date.UTC(latest.year, latest.month - 1, latest.day);
  return tooLate ? 'Enter a real date of birth in the past.' : null;
}

export const DOB_MAX_AGE_YEARS = 121;

/** Onboarding requires a date within the same birth-year range as native. */
export function onboardingDateOfBirthError(
  dob: Partial<DateOfBirth> | null | undefined, now = new Date(),
): string | null {
  if (!dob) return 'Add your date of birth.';
  if (dob.year !== undefined && dob.year < now.getFullYear() - DOB_MAX_AGE_YEARS) return 'Enter a valid date of birth.';
  return dateOfBirthError(dob, now);
}
