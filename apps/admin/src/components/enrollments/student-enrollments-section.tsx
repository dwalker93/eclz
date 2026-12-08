"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { PlusIcon } from "lucide-react"

import { DropEnrollmentDialog } from "@/components/enrollments/drop-enrollment-dialog"
import { EnrollDialog } from "@/components/enrollments/enroll-dialog"
import {
  endReasonLabels,
  lastAccessDay,
  statusLabel,
} from "@/hooks/enrollments/enrollment-view"
import type { EnrollmentRow } from "@/hooks/enrollments/types"
import { useStudentEnrollments } from "@/hooks/enrollments/use-enrollments"
import { billingTypeLabels } from "@/hooks/fee-structures/fee-view"
import { formatDisplayDate } from "@/lib/students-data"

/** The student's enrolments in the branches of the signed-in staff member: enrol into a class or program, drop an active one. */
export function StudentEnrollmentsSection({
  studentId,
  studentName,
}: {
  studentId: string
  studentName: string
}) {
  const query = useStudentEnrollments(studentId)
  const [enrolling, setEnrolling] = useState(false)
  const [dropping, setDropping] = useState<EnrollmentRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const rows = query.data ?? []

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">Enrolments</h3>
        <Button size="sm" variant="outline" onClick={() => setEnrolling(true)}>
          <PlusIcon data-icon="inline-start" />
          Enrol
        </Button>
      </div>
      {notice ? (
        <p role="status" className="text-sm text-muted-foreground">
          {notice}
        </p>
      ) : null}
      {query.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : query.isError && !query.data ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 text-destructive"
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
        <p className="text-muted-foreground">
          Not enrolled in any class or program you can see.
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {rows.map((e) => (
            <EnrollmentItem
              key={e.id}
              enrollment={e}
              onDrop={() => setDropping(e)}
            />
          ))}
        </ul>
      )}
      <EnrollDialog
        open={enrolling}
        onOpenChange={setEnrolling}
        studentId={studentId}
        studentName={studentName}
        onDone={setNotice}
      />
      <DropEnrollmentDialog
        open={dropping !== null}
        onOpenChange={(open) => !open && setDropping(null)}
        enrollment={dropping}
        onDone={setNotice}
      />
    </section>
  )
}

function EnrollmentItem({
  enrollment: e,
  onDrop,
}: {
  enrollment: EnrollmentRow
  onDrop: () => void
}) {
  const last = lastAccessDay(e)
  return (
    <li className="flex flex-col gap-1 rounded-md border p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium">{e.course.name}</div>
          <div className="text-xs text-muted-foreground">
            {e.course.branch.name}
            {e.intake ? ` · ${e.intake.name}` : ""}
          </div>
        </div>
        <Badge
          variant={e.status === "active" ? "secondary" : "outline"}
          className="rounded-full"
        >
          {statusLabel(e.status)}
        </Badge>
      </div>
      <div className="text-xs text-muted-foreground">
        Enrolled {formatDisplayDate(e.enrolledOn)}
        {e.feeStructure
          ? ` · ${e.feeStructure.name} (${billingTypeLabels[e.feeStructure.billingType]})`
          : " · Free"}
        {e.billingGrade ? ` · billed at ${e.billingGrade.name}` : ""}
      </div>
      <div className="text-xs text-muted-foreground">
        Access from {formatDisplayDate(e.accessStartsOn)}
        {last ? ` to ${formatDisplayDate(last)}` : ""}
        {e.accessStatus === "restricted"
          ? " · restricted for overdue fees"
          : ""}
        {e.endReason ? ` · ${endReasonLabels[e.endReason] ?? e.endReason}` : ""}
      </div>
      {e.status === "active" ? (
        <div className="flex justify-end">
          <Button size="sm" variant="ghost" onClick={onDrop}>
            Drop
          </Button>
        </div>
      ) : null}
    </li>
  )
}
