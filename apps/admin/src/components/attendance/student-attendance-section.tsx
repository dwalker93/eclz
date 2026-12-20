"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { CalendarCheckIcon } from "lucide-react"

import { SectionTitle } from "@/components/students/section-title"
import { useStudentEnrollments } from "@/hooks/enrollments/use-enrollments"
import {
  countsText,
  appliedRange,
  enrolledCourses,
  rateText,
  sessionsText,
  studentRangeProblem,
} from "@/hooks/attendance/student-attendance"
import { useStudentAttendance } from "@/hooks/attendance/use-attendance"
import { ApiError } from "@/lib/api-client"

/**
 * A student's attendance: the rate and the counts over a range of days, for every course together and for each course they are enrolled in. Only
 * sessions of the branches the signed-in staff member may read are counted, and a staff member without `attendance.read` is told so.
 */
export function StudentAttendanceSection({ studentId }: { studentId: string }) {
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const problem = studentRangeProblem(from, to)
  // A range that ends before it starts is not sent; the numbers stay on the last range that was in order, and the message below says why nothing changed.
  const [lastValid, setLastValid] = useState({ from: "", to: "" })
  useEffect(() => {
    if (!problem) setLastValid({ from, to })
  }, [problem, from, to])
  const { from: f, to: t } = appliedRange(from, to, lastValid)
  const enrollments = useStudentEnrollments(studentId)
  const courses = enrolledCourses(enrollments.data ?? [])

  const overall = useStudentAttendance(studentId, "", f, t)
  const forbidden = overall.error instanceof ApiError && overall.error.status === 403
  const settled = overall.data !== undefined && !overall.isPlaceholderData

  return (
    <section className="flex flex-col gap-3" aria-label="Attendance">
      <SectionTitle icon={<CalendarCheckIcon aria-hidden="true" />} title="Attendance" />

      {forbidden ? (
        <p role="status" className="text-muted-foreground">
          You do not have permission to see attendance.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              From
              <Input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                aria-label="Attendance from day"
                aria-invalid={problem ? true : undefined}
                className="h-8 w-auto"
              />
            </label>
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              to
              <Input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                aria-label="Attendance to day"
                aria-invalid={problem ? true : undefined}
                className="h-8 w-auto"
              />
            </label>
            {from !== "" || to !== "" ? (
              <Button variant="ghost" size="sm" onClick={() => { setFrom(""); setTo("") }}>
                Whole record
              </Button>
            ) : null}
          </div>
          {problem ? (
            <p role="alert" className="text-xs text-destructive">
              {problem} The days are not applied until they are in order.
            </p>
          ) : null}

          {overall.isError ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-destructive">
              <p>{overall.error instanceof ApiError ? overall.error.message : "Could not load the attendance."}</p>
              <Button variant="outline" size="sm" onClick={() => void overall.refetch()}>
                Try again
              </Button>
            </div>
          ) : !settled ? (
            <Skeleton className="h-16 w-full" role="status" aria-label="Loading attendance" />
          ) : (
            <div className="flex flex-col gap-1 rounded-lg border px-3 py-3" aria-label="All courses">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-medium">All courses</span>
                <span className="text-lg font-semibold tabular-nums">{rateText(overall.data!.rate)}</span>
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">{countsText(overall.data!)}</p>
              <p className="text-xs text-muted-foreground">{sessionsText(overall.data!.sessions)}</p>
            </div>
          )}

          {overall.isError ? null : enrollments.isError ? (
            <div role="alert" className="flex items-center justify-between gap-3 text-xs text-destructive">
              <p>Could not load the courses for the breakdown.</p>
              <Button variant="outline" size="sm" onClick={() => void enrollments.refetch()}>
                Try again
              </Button>
            </div>
          ) : courses.length > 0 ? (
            <ul className="divide-y rounded-lg border" aria-label="By course">
              {courses.map((c) => (
                <CourseRow key={c.id} studentId={studentId} course={c} from={f} to={t} />
              ))}
            </ul>
          ) : null}

          <p className="text-xs text-muted-foreground">
            Excused sessions are not counted in the rate; cancelled sessions are left out. Only the branches you may read are counted.
          </p>
        </>
      )}
    </section>
  )
}

function CourseRow({ studentId, course, from, to }: { studentId: string; course: { id: string; name: string; branchName: string }; from: string; to: string }) {
  const q = useStudentAttendance(studentId, course.id, from, to)
  const settled = q.data !== undefined && !q.isPlaceholderData
  const refused = q.error instanceof ApiError && q.error.status === 403
  return (
    <li className="flex flex-col gap-0.5 px-3 py-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">
          {course.name} <span className="text-xs font-normal text-muted-foreground">· {course.branchName}</span>
        </span>
        {settled ? <span className="text-sm font-semibold tabular-nums">{rateText(q.data!.rate)}</span> : null}
      </div>
      {q.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {refused ? "Not available in your branches." : "Could not load."}{" "}
          {refused ? null : (
            <button type="button" className="underline" onClick={() => void q.refetch()}>
              Try again
            </button>
          )}
        </p>
      ) : settled ? (
        <>
          <p className="text-xs text-muted-foreground tabular-nums">{countsText(q.data!)}</p>
          <p className="text-xs text-muted-foreground">{sessionsText(q.data!.sessions)}</p>
        </>
      ) : (
        <Skeleton className="h-8 w-full" />
      )}
    </li>
  )
}
