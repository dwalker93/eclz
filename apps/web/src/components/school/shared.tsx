import { Badge } from "@workspace/ui/components/badge"

import { modeText, type ClassRow } from "@/lib/school"

export const selectClass = "h-9 max-w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"

export function Empty({ text }: { text: string }) {
  return <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">{text}</p>
}

/** One dated class. The online link is there only when the server sent one. */
export function ClassLine({ row }: { row: ClassRow }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-2 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">
          <span className="tabular-nums">
            {row.startsAt}–{row.endsAt}
          </span>{" "}
          <span className={row.cancelled ? "line-through" : ""}>{row.courseName}</span>
        </p>
        <p className="text-sm text-muted-foreground">{[modeText(row.deliveryMode), row.room, row.topic].filter(Boolean).join(" · ")}</p>
      </div>
      {row.cancelled ? <Badge variant="destructive">Cancelled</Badge> : null}
      {row.meetingUrl ? (
        <a href={row.meetingUrl} target="_blank" rel="noopener noreferrer" className="text-sm font-medium underline underline-offset-4">
          Join online
        </a>
      ) : null}
    </li>
  )
}
