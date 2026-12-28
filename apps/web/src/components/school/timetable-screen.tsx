"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"

import { LoadState } from "@/components/billing/billing-screen"
import { ClassLine, Empty } from "@/components/school/shared"
import { dayText } from "@/lib/billing"
import { longDay, type Timetable } from "@/lib/school"
import { useLoad } from "@/lib/use-load"

/** One week at a time. A week with no dated classes yet shows the usual times, and says so. */
export function TimetableScreen({ base }: { base: string }) {
  const [day, setDay] = useState<string | null>(null)
  const { data, error, reload } = useLoad<Timetable>(`${base}/timetable${day ? `?day=${day}` : ""}`)
  if (!data) return <LoadState error={error} onRetry={reload} />

  const usual = data.classes.length === 0 && data.usual.length > 0
  const days = [...new Set((usual ? data.usual : data.classes).map((c) => c.date))]

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {dayText(data.from)} – {dayText(data.to)}
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setDay(data.previous)}>
            Previous week
          </Button>
          <Button variant="outline" size="sm" onClick={() => setDay(null)} disabled={data.from <= data.today && data.today <= data.to}>
            This week
          </Button>
          <Button variant="outline" size="sm" onClick={() => setDay(data.next)}>
            Next week
          </Button>
        </div>
      </div>
      {usual ? (
        <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
          Classes for this week have not been added yet. These are the usual weekly times.
        </p>
      ) : null}
      {days.length === 0 ? <Empty text="No classes this week." /> : null}
      {days.map((d) => (
        <section key={d} className="rounded-lg border">
          <h3 className="border-b px-4 py-2 text-sm font-semibold">
            {longDay(d)}
            {d === data.today ? " (today)" : ""}
          </h3>
          <ul className="divide-y">
            {usual
              ? data.usual
                  .filter((c) => c.date === d)
                  .map((c) => (
                    <li key={c.id} className="px-4 py-3 text-sm">
                      <span className="font-medium tabular-nums">
                        {c.startsAt}–{c.endsAt}
                      </span>{" "}
                      {c.courseName}
                      {c.room ? <span className="text-muted-foreground"> · {c.room}</span> : null}
                    </li>
                  ))
              : data.classes.filter((c) => c.date === d).map((c) => <ClassLine key={c.id} row={c} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}
