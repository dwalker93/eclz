"use client"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Separator } from "@workspace/ui/components/separator"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Link2Icon, MapPinIcon } from "lucide-react"

import { StudentAttendanceSection } from "@/components/attendance/student-attendance-section"
import { StudentEnrollmentsSection } from "@/components/enrollments/student-enrollments-section"
import { SectionTitle } from "@/components/students/section-title"
import { StudentGradeSection } from "@/components/students/student-grade-section"
import { StudentGuardiansSection } from "@/components/students/student-guardians-section"
import { LoginSection } from "@/components/students/student-login-section"
import { StudentProfileSection } from "@/components/students/student-profile-section"
import { StudentStatusBadge } from "@/components/students/student-status-badge"
import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { useOrganization } from "@/hooks/organization/use-organization"
import { createdOn } from "@/hooks/students/student-directory"
import { ageOn } from "@/hooks/students/guardian-age"
import { useStudent } from "@/hooks/students/use-student"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate, getInitials } from "@/lib/students-data"

const message = (e: unknown) =>
  e instanceof ApiError ? e.message : "Something went wrong. Try again."

/**
 * One student: header with status, branch and portal state, then profile, portal account, branches, parents, grade and enrolments. Opens from a row of the
 * directory. Everything on it is read from and saved to the server; nothing here is sample data.
 */
export function StudentDetailSheet({
  studentId,
  note = null,
  onClose,
}: {
  studentId: string | null
  /** A line shown at the top, e.g. after registering: a known parent was linked. */
  note?: string | null
  onClose: () => void
}) {
  return (
    <Sheet
      open={studentId !== null}
      onOpenChange={(open) => !open && onClose()}
    >
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:sm:max-w-xl"
      >
        {studentId ? (
          <Body studentId={studentId} note={note} onClose={onClose} />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Body({
  studentId,
  note,
  onClose,
}: {
  studentId: string
  note: string | null
  onClose: () => void
}) {
  const query = useStudent(studentId)
  const organization = useOrganization()
  const day = useOrganizationDay()

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-3 p-6">
        <SheetTitle className="sr-only">Student</SheetTitle>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-24 w-full" />
      </div>
    )
  }
  // A refresh that failed while the details are on screen keeps them (and the temporary password just issued, which cannot be read again) and says so inline.
  // The panel is replaced by the error only when there is nothing to show yet, or the server now refuses this person (signed out, or no longer allowed).
  const refused =
    query.error instanceof ApiError &&
    (query.error.status === 401 || query.error.status === 403)
  if (query.isError && (!query.data || refused)) {
    return (
      <div
        role="alert"
        className="flex flex-col items-start gap-3 p-6 text-sm text-destructive"
      >
        <SheetTitle className="sr-only">Student</SheetTitle>
        <p>{message(query.error)}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
        >
          Try again
        </Button>
      </div>
    )
  }

  const { student, guardians, login, branches, levels } = query.data!
  const primary = branches.find((b) => b.isPrimary) ?? null
  const created = createdOn(
    student.createdAt,
    organization.data?.timezone ?? null
  )
  // Age on the organization's day (not the browser's); nothing is shown until both the birth date and the day are known.
  const age =
    student.dateOfBirth && day.today ? ageOn(student.dateOfBirth, day.today) : null

  return (
    <>
      <SheetHeader className="border-b p-6 pr-14">
        <div className="flex items-start gap-3">
          <Avatar size="lg" className="mt-0.5">
            <AvatarFallback className="text-sm">
              {getInitials(student.fullName)}
            </AvatarFallback>
          </Avatar>
          <div className="flex min-w-0 flex-col gap-1">
            <SheetTitle className="text-lg">{student.fullName}</SheetTitle>
            <SheetDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono">{student.studentNo}</span>
              {age !== null ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Age {age}</span>
                </>
              ) : null}
              {created ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Created {formatDisplayDate(created)}</span>
                </>
              ) : null}
            </SheetDescription>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              <StudentStatusBadge status={student.status} />
              <Badge variant="outline" className="rounded-full">
                <MapPinIcon data-icon="inline-start" />
                {primary?.name ?? "No branch"}
              </Badge>
              {login ? (
                <Badge
                  variant="outline"
                  className="rounded-full text-muted-foreground"
                >
                  <Link2Icon data-icon="inline-start" />
                  Portal linked
                </Badge>
              ) : null}
            </div>
          </div>
        </div>
      </SheetHeader>

      <div className="flex flex-col gap-6 p-6 text-sm">
        {query.isError ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 text-destructive"
          >
            <p>
              Could not refresh these details: {message(query.error)} What is
              shown may be out of date.
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={query.isFetching}
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}
        {note ? (
          <p role="status" className="text-muted-foreground">
            {note}
          </p>
        ) : null}

        <StudentProfileSection student={student} />
        <Separator />

        <LoginSection
          studentId={studentId}
          login={login}
          refreshing={query.isFetching}
          onRefresh={() => void query.refetch()}
        />
        <Separator />

        <section className="flex flex-col gap-3">
          <SectionTitle
            icon={<MapPinIcon aria-hidden="true" />}
            title="Branches"
          />
          <div className="divide-y rounded-lg border">
            {branches.map((b) => (
              <div
                key={b.branchId}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5"
              >
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{b.name}</span>
                  {b.isPrimary ? (
                    <Badge variant="secondary" className="rounded-full text-xs">
                      Primary
                    </Badge>
                  ) : null}
                </div>
                <span className="text-sm text-muted-foreground">
                  Joined {formatDisplayDate(b.joinedOn)}
                </span>
              </div>
            ))}
          </div>
        </section>
        <Separator />

        <StudentGuardiansSection studentId={studentId} guardians={guardians} />
        <Separator />

        <StudentGradeSection studentId={studentId} levels={levels} />
        <Separator />

        <StudentEnrollmentsSection
          studentId={studentId}
          studentName={student.fullName}
        />
        <Separator />

        <StudentAttendanceSection studentId={studentId} />
      </div>

      <div className="sticky bottom-0 flex items-center justify-end gap-2 border-t bg-popover p-4">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </>
  )
}
