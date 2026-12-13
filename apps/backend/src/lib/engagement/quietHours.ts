// === QUIET HOURS =========================================================
//
// A lifecycle message must not arrive while the member is asleep. The window
// is expressed in the member's own timezone (the only timezone the platform
// trusts: `User.timezone`), and the default window is 21:00–07:00 in
// Africa/Addis_Ababa.
//
// WHY THIS IS NOT `new Date().getHours()`
// The server's clock is UTC. A member in Addis Ababa who is asleep must not
// be mailed at 21:00 UTC because that is 00:00 for them. Every calculation
// here goes through `Intl.DateTimeFormat`, which is the platform's own
// timezone database — no bundled offset table that silently goes stale.
//
// WHY A DEFERRAL IS NOT A SEND
// `deliverAt` is the instant the message MAY go out. The caller defers it;
// nothing is sent during quiet hours and the 24-hour allowance is not spent,
// because a deferred message never reached anybody.
// ==========================================================================

export interface QuietHoursConfig {
  /** Local hour the quiet window opens (inclusive). */
  startHour: number;
  /** Local hour the quiet window closes (exclusive). */
  endHour: number;
  /** IANA zone, e.g. "Africa/Addis_Ababa". */
  timeZone: string;
}

export interface QuietHoursDecision {
  /** True when the moment falls inside the quiet window. */
  quiet: boolean;
  /** The instant the message may be delivered. */
  deliverAt: Date;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function zonedParts(date: Date, timeZone: string): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const parts: Record<string, string> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") parts[part.type] = part.value;
  }

  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

/** The zone's UTC offset, in milliseconds, at a given instant. */
function offsetMsAt(date: Date, timeZone: string): number {
  const p = zonedParts(date, timeZone);
  const asUtc = Date.UTC(
    p.year,
    p.month - 1,
    p.day,
    p.hour,
    p.minute,
    p.second,
  );
  // The formatter rounds to whole seconds, so drop the sub-second part of the
  // instant before comparing.
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/**
 * The UTC instant of a wall-clock time in a zone.
 *
 * Two passes: the first guess uses the offset at the naive instant, the second
 * corrects it with the offset that actually applies. That is enough for every
 * real zone, including the half-hour and 45-minute ones.
 */
function zonedWallClockToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const naive = Date.UTC(year, month - 1, day, hour, minute, 0);
  let utc = naive - offsetMsAt(new Date(naive), timeZone);
  utc = naive - offsetMsAt(new Date(utc), timeZone);
  return new Date(utc);
}

/** Whether the local wall-clock hour is inside the quiet window. */
export function isQuietHour(
  now: Date,
  config: QuietHoursConfig,
): boolean {
  const { startHour, endHour, timeZone } = config;

  // A window whose ends are equal is treated as "no quiet hours" rather than
  // "quiet all day": a misconfiguration must not silence the channel forever.
  if (startHour === endHour) return false;

  const { hour, minute } = zonedParts(now, timeZone);
  const localHour = hour + minute / 60;

  if (startHour < endHour) {
    return localHour >= startHour && localHour < endHour;
  }

  // Overnight window, e.g. 21:00 → 07:00.
  return localHour >= startHour || localHour < endHour;
}

/**
 * When may a message be delivered?
 *
 * Outside the quiet window the answer is "now". Inside it, the answer is the
 * next local occurrence of the end hour.
 */
export function quietHoursDecision(
  now: Date,
  config: QuietHoursConfig,
): QuietHoursDecision {
  if (!isQuietHour(now, config)) {
    return { quiet: false, deliverAt: now };
  }

  const { startHour, endHour, timeZone } = config;
  const { year, month, day, hour, minute } = zonedParts(now, timeZone);
  const localHour = hour + minute / 60;

  // In an overnight window, a moment before the end hour belongs to the same
  // local day; a moment after the start hour belongs to the next one.
  const crossesMidnight = startHour > endHour;
  const afterStart = crossesMidnight && localHour >= startHour;
  const dayOffset = afterStart ? 1 : 0;

  const calendar = new Date(Date.UTC(year, month - 1, day + dayOffset));
  const deliverAt = zonedWallClockToUtc(
    calendar.getUTCFullYear(),
    calendar.getUTCMonth() + 1,
    calendar.getUTCDate(),
    endHour,
    0,
    timeZone,
  );

  return { quiet: true, deliverAt };
}
