"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Card, CardContent } from "@workspace/ui/components/card"
import { Label } from "@workspace/ui/components/label"

import { LoadState } from "@/components/billing/billing-screen"
import { Empty, selectClass } from "@/components/school/shared"
import { dayText } from "@/lib/billing"
import { monthText, statusText, type AttendanceLog } from "@/lib/school"
import { useLoad } from "@/lib/use-load"

export function AttendanceScreen({ base }: { base: string }) {
  const [courseId, setCourseId] = useState("")
  const [month, setMonth] = useState("")
  const query = new URLSearchParams({ ...(courseId ? { courseId } : {}), ...(month ? { month } : {}) }).toString()
  const { data, error, reload } = useLoad<AttendanceLog>(`${base}/attendance/log${query ? `?${query}` : ""}`)
  // The filters stay on screen while the next selection loads.
  const [seen, setSeen] = useState<AttendanceLog>()
  if (data && data !== seen) setSeen(data)
  const lists = data ?? seen
  if (!lists) return <LoadState error={error} onRetry={reload} />

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <Label htmlFor="attendance-course">Course</Label>
          <select id="attendance-course" value={courseId} onChange={(e) => setCourseId(e.target.value)} className={selectClass}>
            <option value="">All courses</option>
            {lists.courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="attendance-month">Month</Label>
          <select id="attendance-month" value={month} onChange={(e) => setMonth(e.target.value)} className={selectClass}>
            <option value="">All months</option>
            {lists.months.map((m) => (
              <option key={m} value={m}>
                {monthText(m)}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!data ? (
        <LoadState error={error} onRetry={reload} />
      ) : (
        <>
          <Card>
            <CardContent>
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                {(
                  [
                    ["Attendance", data.summary.rate === null ? "—" : `${data.summary.rate}%`],
                    ["Present", data.summary.present],
                    ["Late", data.summary.late],
                    ["Absent", data.summary.absent],
                    ["Excused", data.summary.excused],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt className="text-sm text-muted-foreground">{label}</dt>
                    <dd className="text-2xl font-semibold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">Late counts as attended. Excused classes are left out of the percentage.</p>
            </CardContent>
          </Card>
          {data.classes.length === 0 ? (
            <Empty text="No attendance has been marked." />
          ) : (
            <ul className="divide-y rounded-lg border">
              {data.classes.map((c) => (
                <li key={c.sessionId} className="flex items-start justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">{c.courseName}</p>
                    <p className="text-sm text-muted-foreground">{[`${dayText(c.date)}, ${c.startsAt}`, c.topic].filter(Boolean).join(" · ")}</p>
                  </div>
                  <Badge variant={c.status === "absent" ? "destructive" : c.status === "present" ? "default" : "secondary"}>{statusText(c.status)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  )
}
