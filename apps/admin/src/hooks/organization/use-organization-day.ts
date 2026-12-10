import { useEffect, useState } from "react"

import { isValidTimeZone, msUntilNextDay, todayIn } from "./organization-day"
import { useOrganization } from "./use-organization"

export type OrganizationDay =
  | { status: "loading"; today: null; message: null; retry: () => void; retrying: boolean }
  | { status: "error"; today: null; message: string; retry: () => void; retrying: boolean }
  | { status: "ready"; today: string; message: null; retry: () => void; retrying: boolean }

/**
 * Today in the organization's own time zone, from `GET /admin/organization`. There is no fallback zone: until the settings load, or when they cannot be
 * read (or hold a zone this browser does not know), `today` is null and a screen that needs the day waits or shows the error with `retry`. The day
 * advances at the zone's midnight, so a screen left open past midnight moves on by itself.
 */
export function useOrganizationDay(): OrganizationDay {
  const org = useOrganization()
  const timeZone = org.data?.timezone ?? null
  const valid = timeZone !== null && isValidTimeZone(timeZone)
  const [, setTick] = useState(0)

  useEffect(() => {
    if (!valid || timeZone === null) return
    const timer = window.setTimeout(() => setTick((n) => n + 1), msUntilNextDay(timeZone))
    return () => window.clearTimeout(timer)
  })

  const retry = () => void org.refetch()
  const retrying = org.isFetching
  if (org.isError) return { status: "error", today: null, message: org.error.message, retry, retrying }
  if (timeZone === null) return { status: "loading", today: null, message: null, retry, retrying }
  if (!valid) {
    return { status: "error", today: null, message: `The organization's time zone (${timeZone}) is not one this browser knows.`, retry, retrying }
  }
  return { status: "ready", today: todayIn(timeZone), message: null, retry, retrying }
}
