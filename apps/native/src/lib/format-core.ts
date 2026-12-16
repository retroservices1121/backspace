// Pure display formatting (relative time, compact counts). No React Native, Expo or workspace imports,
// so it compiles on its own for `node --test` (see tsconfig.test.json).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Short relative time like web's post header (`timeAgoStringAbbreviation`): "now", "5m", "3h", "2d".
 * From a week on it shows the date ("Mar 4"), with the year when it is not the current year. Future
 * timestamps (clock skew) read as "now". Invalid input reads as ''.
 */
export function relativeTime(input: string | number | Date, now: number = Date.now()): string {
  const date = input instanceof Date ? input : new Date(input);
  const time = date.getTime();
  if (Number.isNaN(time)) return '';
  const diff = now - time;
  if (diff < MINUTE) return 'now';
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)}d`;
  const label = `${MONTHS[date.getMonth()]} ${date.getDate()}`;
  return date.getFullYear() === new Date(now).getFullYear() ? label : `${label}, ${date.getFullYear()}`;
}

function trim(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

/** Compact count for action bars: 999, 1.2K, 12K, 1.5M, 2B. Negative or invalid counts read as 0. */
export function compactCount(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const n = Math.floor(value);
  if (n < 1_000) return String(n);
  if (n < 10_000) return `${trim(Math.floor(n / 100) / 10)}K`;
  if (n < 1_000_000) return `${Math.floor(n / 1_000)}K`;
  if (n < 10_000_000) return `${trim(Math.floor(n / 100_000) / 10)}M`;
  if (n < 1_000_000_000) return `${Math.floor(n / 1_000_000)}M`;
  return `${trim(Math.floor(n / 100_000_000) / 10)}B`;
}
