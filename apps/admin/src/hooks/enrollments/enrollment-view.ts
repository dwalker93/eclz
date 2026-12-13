import type { CourseRow } from "@/hooks/courses/types"
import type { FeeStructureRow } from "@/hooks/fee-structures/types"
import type { IntakeRow } from "@/hooks/intakes/types"
import { formatDisplayDate } from "@/lib/students-data"
import type { EnrollmentRow } from "./types"

/** The day before a YYYY-MM-DD day. Access ends on an exclusive day, so this is the last day with access. */
export function dayBefore(iso: string): string {
  const [y = 0, m = 1, d = 1] = iso.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d - 1))
  return date.toISOString().slice(0, 10)
}

export const lastAccessDay = (
  e: Pick<EnrollmentRow, "accessEndsOn">
): string | null => (e.accessEndsOn ? dayBefore(e.accessEndsOn) : null)

/** What the drop dialog says about paid access that already has an end: the last day written like every other date on the enrolment screens. Null when there is none. */
export const paidAccessNotice = (
  e: Pick<EnrollmentRow, "accessEndsOn">
): string | null =>
  e.accessEndsOn
    ? `Paid access already runs only until ${formatDisplayDate(dayBefore(e.accessEndsOn))}; it will not be extended.`
    : null

export type AccessLabel = "Access active" | "Restricted" | "No access"

/**
 * What an enrolment's access badge says on a day. Access is in effect while the enrolment is active or completed and the day is inside its access range
 * (the end is exclusive); the overdue overlay then marks it restricted. An enrolment that is over, not started, or past its end has no access at all, so
 * the overlay is not shown on it.
 */
export function accessLabel(
  e: Pick<EnrollmentRow, "status" | "accessStatus" | "accessStartsOn" | "accessEndsOn">,
  today: string
): AccessLabel {
  const inEffect =
    (e.status === "active" || e.status === "completed") &&
    e.accessStartsOn <= today &&
    (e.accessEndsOn === null || today < e.accessEndsOn)
  if (!inEffect) return "No access"
  return e.accessStatus === "restricted" ? "Restricted" : "Access active"
}

export const statusLabels: Record<string, string> = {
  active: "Active",
  dropped: "Dropped",
  completed: "Completed",
  transferred: "Transferred",
}
export const statusLabel = (status: string) => statusLabels[status] ?? status

export const endReasonLabels: Record<string, string> = {
  dropped: "Dropped",
  promoted: "Moved up a grade",
  course_ended: "Course ended",
  transferred: "Transferred",
}

/** Only active classes and programs take new enrolments (the server refuses any other). */
export const enrollableCourses = (courses: CourseRow[]) =>
  courses.filter((c) => c.status === "active")

/** A scheduled program needs an intake; classes and self-paced programs have none (C2). */
export const needsIntake = (c: Pick<CourseRow, "kind" | "learningMode">) =>
  c.kind === "program" && c.learningMode === "scheduled"

/** The open intakes of one program: the only ones an enrolment may use. */
export const openIntakesOf = (intakes: IntakeRow[], courseId: string) =>
  intakes.filter((i) => i.program.id === courseId && i.status === "open")

/**
 * Seats left, as the server counts them (C5): with an intake only the intake's own limit decides; without one, the course limit.
 * Null means no limit.
 */
export function seatsLeft(
  course: Pick<CourseRow, "capacity" | "activeEnrollments">,
  intake: Pick<IntakeRow, "capacity" | "enrolledCount"> | null
): number | null {
  if (intake)
    return intake.capacity === null
      ? null
      : Math.max(0, intake.capacity - intake.enrolledCount)
  return course.capacity === null
    ? null
    : Math.max(0, course.capacity - course.activeEnrollments)
}

/** The active fee options of a course that an enrolment into this intake (or none) may use. */
export const feeOptionsFor = (
  structures: FeeStructureRow[],
  courseId: string,
  intakeId: string | null
) =>
  structures.filter(
    (s) =>
      s.course &&
      s.isActive &&
      s.course.id === courseId &&
      (!s.intake || s.intake.id === intakeId)
  )

export type FeeChoice =
  | { kind: "free" }
  | { kind: "auto"; option: FeeStructureRow }
  | { kind: "choose" }

/**
 * What the server picks when no fee option is named (D1, D12): an intake default first, then the course default, then the only active option.
 * A course with no fee structure at all is free; otherwise with no usable default and several options the person must choose.
 */
export function feeChoice(
  structuresOfCourse: FeeStructureRow[],
  intakeId: string | null
): FeeChoice {
  const usable = structuresOfCourse.filter(
    (s) => s.isActive && (!s.intake || s.intake.id === intakeId)
  )
  const defaults = usable.filter((s) => s.isDefault)
  const pick =
    defaults.find((s) => s.intake) ??
    defaults[0] ??
    (usable.length === 1 ? usable[0] : undefined)
  if (pick) return { kind: "auto", option: pick }
  return structuresOfCourse.length === 0 ? { kind: "free" } : { kind: "choose" }
}
