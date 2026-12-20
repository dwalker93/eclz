/** The attendance section of the student sheet, as plain functions so it is tested without a browser. */
import { nextDay } from "@/hooks/fee-structures/fee-form"
import type { EnrollmentRow } from "@/hooks/enrollments/types"
import type { AttendanceStatus } from "./types"

export interface StudentAttendance {
  present: number
  late: number
  absent: number
  excused: number
  /** Sessions marked, cancelled ones left out. */
  sessions: number
  /** Percent of present or late among present, late and absent (excused sessions are not counted); null when there is nothing to judge. */
  rate: number | null
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

/**
 * The query string of `GET /admin/students/:id/attendance`. The sheet's range is inclusive of both days; the server's `to` is exclusive, so the
 * last day is sent as the day after. A day that is not a whole day is left out.
 */
export function studentAttendanceQuery(p: { courseId: string; from: string; to: string }): URLSearchParams {
  const qs = new URLSearchParams()
  if (p.courseId !== "") qs.set("courseId", p.courseId)
  if (DAY.test(p.from)) qs.set("from", p.from)
  if (DAY.test(p.to)) qs.set("to", nextDay(p.to))
  return qs
}

/** A range whose start is after its end finds nothing; say so. */
export const studentRangeProblem = (from: string, to: string): string | null =>
  from !== "" && to !== "" && from > to ? "The first day is after the last day." : null

export type StudentRange = { from: string; to: string }

/** The days to ask for: what is typed when it is in order, else the last range that was (a reversed pair does not widen the numbers to the whole record). */
export const appliedRange = (from: string, to: string, lastValid: StudentRange): StudentRange =>
  studentRangeProblem(from, to) === null ? { from, to } : lastValid

/** "92.5%", or "—" when there is nothing to judge. */
export const rateText = (rate: number | null) => (rate === null ? "—" : `${rate}%`)

/** The courses a student is or was enrolled in, once each, by name: what the per-course rows are made of. */
export function enrolledCourses(rows: Pick<EnrollmentRow, "course">[]): { id: string; name: string; branchName: string }[] {
  const seen = new Map<string, { id: string; name: string; branchName: string }>()
  for (const r of rows) if (!seen.has(r.course.id)) seen.set(r.course.id, { id: r.course.id, name: r.course.name, branchName: r.course.branch.name })
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export const STATUS_ORDER: AttendanceStatus[] = ["present", "late", "absent", "excused"]

/** "12 present · 2 late · 1 absent · 0 excused" in a fixed order. */
export const countsText = (a: Pick<StudentAttendance, AttendanceStatus>) => STATUS_ORDER.map((s) => `${a[s]} ${s}`).join(" · ")

/** "No sessions marked" or "18 sessions marked". */
export const sessionsText = (n: number) => (n === 0 ? "No sessions marked" : `${n} ${n === 1 ? "session" : "sessions"} marked`)
