"use client"

import type { ReactNode } from "react"
import { Button } from "@workspace/ui/components/button"

import {
  useOrganizationDay,
  type OrganizationDay,
} from "@/hooks/organization/use-organization-day"

/** The loading line, or the error with "Try again", for a day that is not ready. Renders nothing once it is. */
export function OrganizationDayStatus({ day }: { day: OrganizationDay }) {
  if (day.status === "ready") return null
  if (day.status === "loading") {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading the organization&apos;s date…
      </p>
    )
  }
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 text-sm text-destructive"
    >
      <span>Could not read the organization&apos;s date. {day.message}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={day.retry}
        disabled={day.retrying}
      >
        {day.retrying ? "Retrying" : "Try again"}
      </Button>
    </div>
  )
}

/**
 * Renders `children(today)` once the organization's day is known; until then the status line. Nothing that depends on the day (a date default, a
 * `min`, a check) is built on a guess.
 */
export function OrganizationDayGate({
  children,
}: {
  children: (today: string) => ReactNode
}) {
  const day = useOrganizationDay()
  if (day.status === "ready") return <>{children(day.today)}</>
  return <OrganizationDayStatus day={day} />
}
