import { useEffect, useState } from "react"

import { isValidTimeZone, msUntilNextDay, todayIn } from "./organization-day"
import { useOrganization } from "./use-organization"

type Common = { retry: () => void; retrying: boolean }
export type OrganizationDay =
  | ({ status: "loading"; today: null; message: null; refreshError: null } & Common)
  | ({ status: "error"; today: null; message: string; refreshError: null } & Common)
  /**
   * `refreshError` is set when the settings were read before but the latest refresh failed. The last known zone is still shown, so a form that is open keeps
   * its draft, but saving waits until a refresh succeeds (`dayBlocksSubmit`).
   */
  | ({ status: "ready"; today: string; message: null; refreshError: string | null } & Common)

/** True while a save that depends on the organization's day must wait: the day is not known, or its last refresh failed. */
export function dayBlocksSubmit(day: OrganizationDay): boolean {
  return day.status !== "ready" || day.refreshError !== null
}

/** For a form inside `OrganizationDayGate`, which only has the day itself: whether its save must wait. */
export function useDaySubmitBlocked(): boolean {
  return dayBlocksSubmit(useOrganizationDay())
}

/**
 * Today in the organization's own time zone, from `GET /admin/organization`. There is no fallback zone: until the settings load, or when they cannot be
 * read (or hold a zone this browser does not know), `today` is null and a screen that needs the day waits or shows the error with `retry`. A failed
 * refresh of settings already read keeps the last known day (`refreshError`), so open forms are not torn down. The day advances at the zone's midnight,
 * so a screen left open past midnight moves on by itself.
 */
export function useOrganizationDay(): OrganizationDay {
  const org = useOrganization()
  const timeZone = org.data?.timezone ?? null
  const valid = timeZone !== null && isValidTimeZone(timeZone)
  const today = valid ? todayIn(timeZone) : null
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!valid || timeZone === null) return
    // The date may already have changed between this render and now (a late effect, a throttled tab): move on at once rather than wait out a timer
    // that was worked out for the new date.
    if (todayIn(timeZone) !== today) {
      setTick((n) => n + 1)
      return
    }
    const timer = window.setTimeout(() => setTick((n) => n + 1), msUntilNextDay(timeZone))
    return () => window.clearTimeout(timer)
  })

  const retry = () => void org.refetch()
  const retrying = org.isFetching
  if (timeZone === null) {
    if (org.isError) return { status: "error", today: null, message: org.error.message, refreshError: null, retry, retrying }
    return { status: "loading", today: null, message: null, refreshError: null, retry, retrying }
  }
  if (today === null) {
    return { status: "error", today: null, message: `The organization's time zone (${timeZone}) is not one this browser knows.`, refreshError: null, retry, retrying }
  }
  return { status: "ready", today, message: null, refreshError: org.isError ? org.error.message : null, retry, retrying }
}
