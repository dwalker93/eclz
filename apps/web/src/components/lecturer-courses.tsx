"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { Empty } from "@/components/school/shared"
import { dayText } from "@/lib/billing"
import { modeText, statusText, weekdayName } from "@/lib/school"
import type { Roster, TaughtCourse } from "@/lib/teaching"
import { useLoad } from "@/lib/use-load"

export function LecturerCourses() {
  return (
    <LecturerPage title="My Courses" description="The courses you teach and who is in them.">
      <Courses />
    </LecturerPage>
  )
}

function Courses() {
  const { data, error, reload } = useLoad<{ courses: TaughtCourse[] }>("/lecturer/teaching/courses")
  if (!data) return <LoadState error={error} onRetry={reload} />
  if (data.courses.length === 0) return <Empty text="No courses are assigned to you yet." />

  return (
    <div className="flex flex-col gap-4">
      {data.courses.map((c) => (
        <Course key={c.id} course={c} />
      ))}
    </div>
  )
}

function Course({ course }: { course: TaughtCourse }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="rounded-lg border">
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <h2 className="font-semibold">{course.name}</h2>
          <p className="text-sm text-muted-foreground">{[course.subjectName, course.branchName, modeText(course.deliveryMode)].join(" · ")}</p>
          {course.times.map((t, i) => (
            <p key={i} className="text-sm">
              {weekdayName(t.weekday)} <span className="tabular-nums">{t.startsAt}–{t.endsAt}</span>
              <span className="text-muted-foreground">{[t.intakeName, t.room].filter(Boolean).map((x) => ` · ${x}`)}</span>
            </p>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {course.status === "active" ? null : <Badge variant="secondary">{statusText(course.status)}</Badge>}
          <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Hide students" : `Students (${course.students})`}
          </Button>
        </div>
      </div>
      {open ? <Students courseId={course.id} /> : null}
    </section>
  )
}

function Students({ courseId }: { courseId: string }) {
  const { data, error, reload } = useLoad<Roster>(`/lecturer/teaching/courses/${courseId}/students`)
  if (!data)
    return (
      <div className="border-t p-4">
        <LoadState error={error} onRetry={reload} />
      </div>
    )
  if (data.students.length === 0) return <p className="border-t p-4 text-sm text-muted-foreground">No students are attending this course.</p>
  return (
    <ul className="divide-y border-t">
      {data.students.map((s) => (
        <li key={s.enrollmentId} className="flex flex-wrap justify-between gap-2 px-4 py-2 text-sm">
          <span>
            {s.fullName} <span className="text-muted-foreground">{s.studentNo}</span>
          </span>
          <span className="text-muted-foreground">{[s.intakeName, s.startsOn ? `Starts ${dayText(s.startsOn)}` : null].filter(Boolean).join(" · ")}</span>
        </li>
      ))}
    </ul>
  )
}
