"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"

import { LoadState } from "@/components/billing/billing-screen"
import { Empty } from "@/components/school/shared"
import { dayText } from "@/lib/billing"
import { blockedText, courseStateText, modeText, weekdayName, type CourseRow, type Courses } from "@/lib/school"
import { useLoad } from "@/lib/use-load"

export function CoursesScreen({ base }: { base: string }) {
  const { data, error, reload } = useLoad<Courses>(`${base}/courses`)
  if (!data) return <LoadState error={error} onRetry={reload} />
  const current = data.courses.filter((c) => c.current)
  const past = data.courses.filter((c) => !c.current)

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="current-courses" className="flex flex-col gap-3">
        <h2 id="current-courses" className="text-lg font-semibold">
          Current courses
        </h2>
        {current.length === 0 ? <Empty text="No current courses." /> : <List rows={current} />}
      </section>
      {past.length > 0 ? (
        <section aria-labelledby="past-courses" className="flex flex-col gap-3">
          <h2 id="past-courses" className="text-lg font-semibold">
            Past courses
          </h2>
          <List rows={past} />
        </section>
      ) : null}
    </div>
  )
}

function List({ rows }: { rows: CourseRow[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      {rows.map((c) => (
        <Card key={c.enrollmentId}>
          <CardHeader className="flex flex-row items-start justify-between gap-3">
            <CardTitle>{c.courseName}</CardTitle>
            <Badge variant={c.current ? "default" : "secondary"}>{courseStateText(c)}</Badge>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            <p className="text-muted-foreground">{[c.subjectName, c.intakeName, c.branchName, modeText(c.deliveryMode)].filter(Boolean).join(" · ")}</p>
            {blockedText(c.blocked) ? <p className="rounded-md border border-destructive/40 px-3 py-2 text-destructive">{blockedText(c.blocked)}</p> : null}
            <p>{c.teachers.length ? `Taught by ${c.teachers.join(", ")}` : "Teacher to be confirmed"}</p>
            {c.times.length > 0 ? (
              <ul>
                {c.times.map((t, i) => (
                  <li key={i}>
                    {weekdayName(t.weekday)} {t.startsAt}–{t.endsAt}
                    {t.room ? ` · ${t.room}` : ""}
                  </li>
                ))}
              </ul>
            ) : null}
            <p className="text-xs text-muted-foreground">Enrolled {dayText(c.enrolledOn)}</p>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}
