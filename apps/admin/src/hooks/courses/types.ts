import type { CourseKind, CourseStatus, DeliveryMode, LearningMode } from "@/lib/courses-data"

/** One course of `GET /admin/courses`, limited to the branches the signed-in staff member may see. */
export type CourseRow = {
  id: string
  name: string
  kind: CourseKind
  learningMode: LearningMode
  deliveryMode: DeliveryMode
  attendanceEnabled: boolean
  batchLabel: string | null
  capacity: number | null
  status: CourseStatus
  createdAt: string
  subject: { id: string; name: string; code: string | null }
  branch: { id: string; name: string }
  term: { id: string; name: string } | null
  group: { id: string; name: string } | null
  grades: { id: string; name: string; ordinal: number }[]
  /** Primary first. `sharePercent` arrives as a decimal string. */
  lecturers: { id: string; fullName: string; isPrimary: boolean; sharePercent: string }[]
  /** Enrolments with status active. */
  activeEnrollments: number
}

/** What the edit form sends: only the fields the person changed. The kind, learning mode, branch and subject are fixed once a course exists. */
export type CourseEdit = {
  name?: string
  capacity?: number | null
  deliveryMode?: DeliveryMode
  batchLabel?: string | null
  status?: CourseStatus
}

/** The statuses a course may move to from each status (the server decides; this only shapes the form). */
export const nextCourseStatuses: Record<CourseStatus, CourseStatus[]> = {
  draft: ["active", "archived"],
  active: ["closed", "archived"],
  closed: ["active", "archived"],
  archived: [],
}

/** What `POST /admin/courses/programs` takes: the program, its intake (scheduled programs only), its default fee and an optional primary teacher. */
export type ProgramInput = {
  name: string
  branchId: string
  subjectId: string
  learningMode: LearningMode
  deliveryMode: DeliveryMode
  capacity: number | null
  /** A new program starts as a draft (no enrolment yet) or active. */
  status: "draft" | "active"
  /** Present for a scheduled program and absent for a self-paced one. `endsOn` is the last day. */
  intake?: { name: string; startsOn: string; endsOn: string | null; capacity: number | null }
  /** A one-time package for all grades. `amount` is a decimal string; no months means lifetime access; no name lets the server name it after the subject. */
  fee: { name?: string; amount: string; accessDurationMonths: number | null }
  /** One teacher at a 100% share, who must teach at the branch. */
  lecturerId: string | null
}

/** What the server returns for a created program. */
export type CreatedProgram = {
  course: CourseRow
  intake: { id: string; name: string; startsOn: string; endsOn: string | null; capacity: number | null } | null
  fee: { structureId: string; rateId: string; name: string; amount: string; accessDurationMonths: number | null; effectiveFrom: string }
}

export type FeeFrequency = "monthly" | "per_term"

/**
 * What `POST /admin/courses/classes` takes (class setup): one class is made per grade row, each with its own price and weekly slot. The teacher, fee frequency
 * and term are shared. Times are "HH:MM", the weekday is 1 (Monday) to 7.
 */
export type ClassSetupInput = {
  branchId: string
  subjectId: string
  termId: string
  /** Blank lets the server name the group "<branch> <subject> — <term>". */
  groupName?: string
  batchLabel?: string
  deliveryMode: DeliveryMode
  status: "draft" | "active"
  frequency: FeeFrequency
  /** Blank lets the server name it "<subject> monthly fee" or "<subject> term fee". */
  feeName?: string
  grades: { gradeLevelId: string; amount: string; capacity: number | null; slot: { weekday: number; startsAt: string; endsAt: string; room?: string } }[]
  lecturerId: string | null
}

/** What the server returns for a class setup: the group and the classes made, one per grade in grade order. */
export type CreatedClasses = {
  group: { id: string; name: string; batchLabel: string | null }
  classes: { course: CourseRow; slotId: string; fee: { structureId: string; rateId: string; name: string; frequency: FeeFrequency; amount: string; effectiveFrom: string } }[]
}
