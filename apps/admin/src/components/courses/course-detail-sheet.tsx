"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { cn } from "@workspace/ui/lib/utils"
import { InfoIcon, LayersIcon, UsersRoundIcon } from "lucide-react"

import { CourseStatusBadge } from "@/components/courses/course-status-badge"
import { CourseRosterSection } from "@/components/enrollments/course-roster-section"
import type { CourseRow } from "@/hooks/courses/types"
import {
  courseKindLabels,
  deliveryModeLabels,
  learningModeLabels,
} from "@/lib/courses-data"
import { getInitials } from "@/lib/students-data"

function formatDate(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(iso))
}

type CourseDetailSheetProps = {
  course: CourseRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (course: CourseRow) => void
}

export function CourseDetailSheet({
  course,
  open,
  onOpenChange,
  onEdit,
}: CourseDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-4xl"
      >
        {course ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                {course.name}
                <CourseStatusBadge status={course.status} />
              </SheetTitle>
              <SheetDescription>
                {course.group?.name ?? courseKindLabels[course.kind]} ·{" "}
                {course.subject.name} · {course.branch.name}
              </SheetDescription>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <Badge variant="outline" className="rounded-full">
                  {courseKindLabels[course.kind]}
                </Badge>
                <Badge variant="outline" className="rounded-full">
                  {learningModeLabels[course.learningMode]}
                </Badge>
                <Badge variant="outline" className="rounded-full">
                  {deliveryModeLabels[course.deliveryMode]}
                </Badge>
                <Badge variant="outline" className="rounded-full">
                  {course.grades.length > 0
                    ? course.grades.map((grade) => grade.name).join(", ")
                    : "Not grade-bound"}
                </Badge>
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <section className="flex flex-col gap-3">
                <SectionHeading icon={<InfoIcon />} title="Overview" />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-3">
                  <ProfileField label="Branch" value={course.branch.name} />
                  <ProfileField label="Subject" value={course.subject.name} />
                  <ProfileField
                    label="Course group"
                    value={course.group?.name ?? "—"}
                  />
                  <ProfileField
                    label="Batch label"
                    value={course.batchLabel ?? "—"}
                  />
                  <ProfileField label="Term" value={course.term?.name ?? "—"} />
                  <ProfileField
                    label="Delivery"
                    value={deliveryModeLabels[course.deliveryMode]}
                  />
                  <ProfileField
                    label="Attendance"
                    value={
                      course.attendanceEnabled
                        ? "Enabled"
                        : "Not applicable (self-paced)"
                    }
                  />
                  <ProfileField
                    label="Capacity"
                    value={
                      course.capacity === null
                        ? "No capacity limit"
                        : `${course.capacity} seats`
                    }
                  />
                  <ProfileField
                    label="Enrolled now"
                    value={`${course.activeEnrollments} students`}
                  />
                  <ProfileField
                    label="Created"
                    value={formatDate(course.createdAt)}
                  />
                </dl>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<UsersRoundIcon />}
                  title="Teachers and shares"
                  aside={
                    <span className="text-xs text-muted-foreground">
                      {course.lecturers.length}{" "}
                      {course.lecturers.length === 1 ? "teacher" : "teachers"} ·
                      shares total{" "}
                      {course.lecturers.reduce(
                        (total, item) => total + Number(item.sharePercent),
                        0
                      )}
                      %
                    </span>
                  }
                />
                {course.lecturers.length > 0 ? (
                  <div className="flex flex-col divide-y rounded-lg border">
                    {course.lecturers.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center gap-3 p-3"
                      >
                        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium text-muted-foreground">
                          {getInitials(item.fullName)}
                        </div>
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm font-medium">
                            {item.fullName}
                          </span>
                          <span className="text-xs text-muted-foreground">
                            {item.isPrimary ? "Primary teacher" : "Co-teacher"}
                          </span>
                        </div>
                        <Badge variant="outline" className="rounded-full">
                          {item.sharePercent}% share
                        </Badge>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptySection
                    icon={<UsersRoundIcon />}
                    message="No teacher assigned yet"
                    hint="Assign at least one teacher with a revenue share before publishing the course."
                  />
                )}
                <p className="text-xs text-muted-foreground">
                  Shares apply to course revenue and should total 100% for
                  co-taught courses. Shares are changed on the teacher
                  assignment step, which comes later.
                </p>
              </section>

              <CourseRosterSection courseId={course.id} />

              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<LayersIcon />}
                  title="Grade eligibility"
                />
                {course.grades.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {course.grades.map((grade) => (
                      <Badge
                        key={grade.id}
                        variant="outline"
                        className="rounded-full"
                      >
                        {grade.name}
                      </Badge>
                    ))}
                    <span className="text-xs text-muted-foreground">
                      Used for promotion proposals and fee rates.
                    </span>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Programs are not grade-bound, so no grade eligibility is
                    attached.
                  </p>
                )}
              </section>

              <p className="flex items-start gap-2 rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
                <InfoIcon
                  className="mt-0.5 size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  The weekly schedule is on the Timetable page, fee options and
                  rates on Fee Structures, and intakes on Terms &amp; Intakes.
                </span>
              </p>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t bg-popover p-4">
              <span className="text-xs text-muted-foreground">
                Changes need courses.manage in this branch
              </span>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
                <Button onClick={() => onEdit(course)}>Edit course</Button>
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function SectionHeading({
  icon,
  title,
  aside,
}: {
  icon: ReactNode
  title: string
  aside?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span className="text-muted-foreground [&>svg]:size-4">{icon}</span>
        {title}
      </h3>
      {aside}
    </div>
  )
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="truncate text-sm" title={value}>
        {value}
      </dd>
    </div>
  )
}

function EmptySection({
  icon,
  message,
  hint,
}: {
  icon: ReactNode
  message: string
  hint: string
}) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center">
      <div className="flex size-8 items-center justify-center rounded-full bg-muted text-muted-foreground [&>svg]:size-4">
        {icon}
      </div>
      <span className="text-sm font-medium">{message}</span>
      <p className="max-w-sm text-sm text-muted-foreground">{hint}</p>
    </div>
  )
}
