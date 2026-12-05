"use client"

import { Button } from "@workspace/ui/components/button"
import { TriangleAlertIcon } from "lucide-react"

type RefreshFailedNoticeProps = {
  /** What was being refreshed, e.g. "courses". */
  what: string
  message: string
  retrying: boolean
  onRetry: () => void
}

/** Shown beside data that is still on screen when a refresh fails, so the rows and their actions stay usable. */
export function RefreshFailedNotice({ what, message, retrying, onRetry }: RefreshFailedNoticeProps) {
  return (
    <div
      role="alert"
      className="mx-4 my-3 flex flex-wrap items-center gap-3 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm sm:mx-6"
    >
      <TriangleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        Could not refresh {what}; showing the last loaded list. {message}
      </span>
      <Button variant="outline" size="sm" onClick={onRetry} disabled={retrying}>
        {retrying ? "Retrying" : "Try again"}
      </Button>
    </div>
  )
}
