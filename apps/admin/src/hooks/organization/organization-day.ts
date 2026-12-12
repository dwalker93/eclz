/**
 * The organization's day: the calendar date in its time zone. The server decides what "today" is for every rule; the screens use this only to label dates,
 * set defaults and `min` limits the way the server will read them. Pure, so it is tested without a browser.
 */

/** True when `Intl` knows the zone (an IANA name such as `Asia/Colombo`). */
export function isValidTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone })
    return true
  } catch {
    return false
  }
}

function partsOf(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now)
  const get = (type: string) => parts.find((p) => p.type === type)!.value
  return { year: get("year"), month: get("month"), day: get("day"), hour: Number(get("hour")), minute: Number(get("minute")), second: Number(get("second")) }
}

/** The date (YYYY-MM-DD) in `timeZone` at `now`. Throws a RangeError for a zone `Intl` does not know; check with `isValidTimeZone` first. */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  const p = partsOf(now, timeZone)
  return `${p.year}-${p.month}-${p.day}`
}

const WINDOW_MS = 3_600_000

/**
 * Milliseconds until the date in `timeZone` changes (plus a 50 ms margin), at most one hour: a timer for longer would drift over a clock change, and the
 * caller schedules the next one when this fires, so a shorter wait costs nothing. The change is searched for, not computed from the time of day: where
 * the clocks jump before midnight (a daylight-saving change in America/Nuuk puts the new date one hour early) "24 hours minus the time of day" is wrong.
 */
export function msUntilNextDay(timeZone: string, now: Date = new Date()): number {
  const t0 = now.getTime()
  const day = todayIn(timeZone, now)
  if (todayIn(timeZone, new Date(t0 + WINDOW_MS)) === day) return WINDOW_MS
  // The date at +0 is `day` and at +WINDOW_MS it is not: bisect to the first millisecond where it differs.
  let lo = 0
  let hi = WINDOW_MS
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (todayIn(timeZone, new Date(t0 + mid)) === day) lo = mid
    else hi = mid
  }
  return hi + 50
}
