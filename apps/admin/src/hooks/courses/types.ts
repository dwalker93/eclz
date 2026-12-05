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
