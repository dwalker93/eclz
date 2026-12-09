"use client"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Skeleton } from "@workspace/ui/components/skeleton"

import { statusLabel } from "@/hooks/enrollments/enrollment-view"
import { useCourseEnrollments } from "@/hooks/enrollments/use-enrollments"

/** The most rows the server returns for one course. */
const ROSTER_LIMIT = 500

/** Who is enrolled in a course, read only: enrolling and dropping happen on the student. At most 500 rows, active ones first. */
export function CourseRosterSection({ courseId }: { courseId: string }) {
  const query = useCourseEnrollments(courseId)
  const rows = query.data ?? []
  const active = rows.filter((e) => e.status === "active").length

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Enrolled students</h3>
        {query.data ? (
          <span className="text-xs text-muted-foreground">
            {rows.length >= ROSTER_LIMIT
              ? `${active} active among the first ${ROSTER_LIMIT} shown`
              : `${active} active · ${rows.length} in all`}
          </span>
        ) : null}
      </div>
      {query.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : query.isError && !query.data ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 text-sm text-destructive"
        >
          <p>Could not load the enrolments.</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void query.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          No student is enrolled yet. Enrol students from the Students page.
        </p>
      ) : (
        <ul className="flex flex-col divide-y rounded-lg border">
          {rows.map((e) => (
            <li
              key={e.id}
              className="flex items-center justify-between gap-3 p-3 text-sm"
            >
              <div className="min-w-0">
                <div className="truncate font-medium">{e.student.fullName}</div>
                <div className="text-xs text-muted-foreground">
                  <span className="font-mono">{e.student.studentNo}</span>
                  {e.intake ? ` · ${e.intake.name}` : ""}
                </div>
              </div>
              <Badge
                variant={e.status === "active" ? "secondary" : "outline"}
                className="rounded-full"
              >
                {statusLabel(e.status)}
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
