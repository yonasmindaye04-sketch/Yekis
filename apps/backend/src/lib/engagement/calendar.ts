// === UTC CALENDAR HELPERS ==================================================
//
// One place for the month arithmetic the engagement system relies on.
//
// WHY THIS EXISTS
// JavaScript's Date setters OVERFLOW instead of clamping: 2026-03-31 minus
// one month via setMonth() lands on 2026-03-03, because "February 31" does
// not exist. Used for a retention cutoff, that silently deletes (or keeps)
// the wrong days. The same setters also read LOCAL time, so the answer moved
// with the host's timezone. Every rule here is UTC and clamps the day to the
// end of the target month.
// ==========================================================================

/** The UTC calendar month a timestamp belongs to, as "YYYY-MM". */
export function monthKeyOf(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** The first instant of a "YYYY-MM" month. */
export function monthStartOf(monthKey: string): Date {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, 1));
}

/** The month key `offset` months after `monthKey`. */
export function addMonths(monthKey: string, offset: number): string {
  const [year, month] = monthKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1 + offset, 1));
  return monthKeyOf(shifted);
}

/** How many days a UTC month has (monthIndex is zero-based, like Date). */
export function daysInUtcMonth(year: number, monthIndex: number): number {
  // Day 0 of the following month is the last day of this one.
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

/**
 * The instant `months` whole months before `now`, in UTC.
 *
 * The time of day is preserved and the day is CLAMPED to the end of the
 * target month: 2026-03-31 minus 1 month is 2026-02-28, minus 13 months is
 * 2025-02-28, and 2028-02-29 minus 12 months is 2027-02-28. Nothing here
 * reads the host timezone.
 */
export function monthsAgo(now: Date, months: number): Date {
  const whole = Math.max(0, Math.trunc(months));
  const target = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth() - whole,
      1,
      now.getUTCHours(),
      now.getUTCMinutes(),
      now.getUTCSeconds(),
      now.getUTCMilliseconds(),
    ),
  );
  const lastDay = daysInUtcMonth(target.getUTCFullYear(), target.getUTCMonth());
  target.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  return target;
}
