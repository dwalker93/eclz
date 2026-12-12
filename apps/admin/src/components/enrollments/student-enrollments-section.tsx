"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { CircleAlertIcon, PlusIcon, UsersRoundIcon } from "lucide-react"

import { DropEnrollmentDialog } from "@/components/enrollments/drop-enrollment-dialog"
import { EnrollDialog } from "@/components/enrollments/enroll-dialog"
import { SectionTitle } from "@/components/students/section-title"
import {
  accessLabel,
  endReasonLabels,
  lastAccessDay,
  statusLabel,
} from "@/hooks/enrollments/enrollment-view"
import type { EnrollmentRow } from "@/hooks/enrollments/types"
import { useStudentEnrollments } from "@/hooks/enrollments/use-enrollments"
import { billingTypeLabels } from "@/hooks/fee-structures/fee-view"
import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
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
  // The day the access badges are read on is the organization's; until it is known they say nothing.
  const day = useOrganizationDay()
  const today = day.status === "ready" ? day.today : null

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <SectionTitle
          icon={<UsersRoundIcon aria-hidden="true" />}
          title="Enrolments"
        />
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
              today={today}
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
  today,
  onDrop,
}: {
  enrollment: EnrollmentRow
  /** The organization's day, or null while it is not known. */
  today: string | null
  onDrop: () => void
}) {
  const last = lastAccessDay(e)
  const access = today ? accessLabel(e, today) : null
  return (
    <li className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{e.course.name}</span>
          <span className="text-xs text-muted-foreground">
            {e.course.kind === "class" ? "Class" : "Program"} ·{" "}
            {e.course.branch.name}
            {e.intake ? ` · ${e.intake.name}` : ""}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={e.status === "active" ? "secondary" : "outline"}
            className="rounded-full"
          >
            {statusLabel(e.status)}
          </Badge>
          {access ? (
            <Badge
              variant="outline"
              className={
                access === "Access active"
                  ? "rounded-full border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                  : "rounded-full text-muted-foreground"
              }
            >
              {access}
            </Badge>
          ) : null}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-2 text-xs text-muted-foreground sm:grid-cols-2">
        <span>
          Enrolled{" "}
          <span className="text-foreground">
            {formatDisplayDate(e.enrolledOn)}
          </span>
        </span>
        <span>
          Fee{" "}
          <span className="text-foreground">
            {e.feeStructure
              ? `${e.feeStructure.name} (${billingTypeLabels[e.feeStructure.billingType]})`
              : "Free"}
            {e.billingGrade ? ` · billed at ${e.billingGrade.name}` : ""}
          </span>
        </span>
        <span>
          Access from{" "}
          <span className="text-foreground">
            {formatDisplayDate(e.accessStartsOn)}
          </span>
        </span>
        <span>
          Access until{" "}
          <span className="text-foreground">
            {last ? formatDisplayDate(last) : "Ongoing / lifetime"}
          </span>
        </span>
      </div>
      {e.endReason ? (
        <span className="text-xs text-muted-foreground">
          Ended: {endReasonLabels[e.endReason] ?? e.endReason}
        </span>
      ) : null}
      {access === "Restricted" ? (
        <div className="flex items-start gap-2 rounded-md bg-amber-500/10 px-2.5 py-2 text-xs text-amber-800 dark:text-amber-300">
          <CircleAlertIcon
            className="mt-0.5 size-3.5 shrink-0"
            aria-hidden="true"
          />
          <span>
            Access restricted for overdue fees. The enrolment and its invoices
            remain on record.
          </span>
        </div>
      ) : null}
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
