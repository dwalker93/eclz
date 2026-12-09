import type { SessionRow, SlotRow } from "./types"

export const WEEKDAYS = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
  { value: 7, label: "Sunday" },
] as const

export const weekdayName = (weekday: number) =>
  WEEKDAYS[weekday - 1]?.label ?? ""

export type SlotFilters = {
  branch: string
  course: string
  grade: string
  teacher: string
  delivery: string
  query: string
}
export const NO_FILTERS: SlotFilters = {
  branch: "all",
  course: "all",
  grade: "all",
  teacher: "all",
  delivery: "all",
  query: "",
}

export const hasFilters = (f: SlotFilters) =>
  f.query.trim() !== "" ||
  (["branch", "course", "grade", "teacher", "delivery"] as const).some(
    (k) => f[k] !== "all"
  )

function courseMatches(c: SlotRow["course"], branchId: string, f: SlotFilters) {
  if (f.branch !== "all" && branchId !== f.branch) return false
  if (f.course !== "all" && c.id !== f.course) return false
  if (f.grade !== "all" && !c.grades.some((g) => g.id === f.grade)) return false
  if (f.teacher !== "all" && !c.lecturers.some((l) => l.id === f.teacher))
    return false
  if (f.delivery !== "all" && c.deliveryMode !== f.delivery) return false
  return true
}

/** The slots that match every filter and the search (course, subject, branch, room, teacher, grade, intake). */
export function filterSlots(slots: SlotRow[], f: SlotFilters): SlotRow[] {
  const q = f.query.trim().toLowerCase()
  return slots.filter((s) => {
    if (!courseMatches(s.course, s.branch.id, f)) return false
    if (!q) return true
    return [
      s.course.name,
      s.course.subjectName,
      s.branch.name,
      s.room ?? "",
      s.intake?.name ?? "",
      ...s.course.lecturers.map((l) => l.fullName),
      ...s.course.grades.map((g) => g.name),
    ].some((v) => v.toLowerCase().includes(q))
  })
}

/**
 * Sessions carry only the course and branch names, so the filters reach them through the courses of the slots: with a filter set, a session shows only
 * if its course has a weekly slot that matches. The search looks at the course name and the topic.
 */
export function filterSessions(
  sessions: SessionRow[],
  slots: SlotRow[],
  f: SlotFilters
): SessionRow[] {
  const q = f.query.trim().toLowerCase()
  // Branch, course, grade and teacher live on the slots, so a session is matched through the courses of the slots. Delivery is on the session itself and
  // is read from it, so a course with no weekly slot is still filtered by it correctly.
  // The course is on the session itself, and the branch is matched by the name the slots give that branch, so neither needs a weekly slot to match. Only
  // grade and teacher live on the course and are read through the slots.
  const throughSlots = f.grade !== "all" || f.teacher !== "all"
  const allowed = new Set(
    slots
      .filter((s) =>
        courseMatches(s.course, s.branch.id, {
          ...f,
          branch: "all",
          course: "all",
          query: "",
          delivery: "all",
        })
      )
      .map((s) => s.course.id)
  )
  const branchNames = new Set(
    f.branch === "all"
      ? []
      : slots.filter((s) => s.branch.id === f.branch).map((s) => s.branch.name)
  )
  return sessions.filter((s) => {
    if (f.course !== "all" && s.courseId !== f.course) return false
    if (f.branch !== "all" && !branchNames.has(s.branchName)) return false
    if (throughSlots && !allowed.has(s.courseId)) return false
    if (f.delivery !== "all" && s.deliveryMode !== f.delivery) return false
    if (!q) return true
    return [s.courseName, s.topic ?? ""].some((v) =>
      v.toLowerCase().includes(q)
    )
  })
}

type Option = { value: string; label: string }
const byLabel = (a: Option, b: Option) =>
  a.label.localeCompare(b.label) || a.value.localeCompare(b.value)
const unique = (items: Option[]) =>
  [...new Map(items.map((o) => [o.value, o])).values()].sort(byLabel)

/** The filter choices, built from the slots on the screen. Each starts with "all". */
export function filterOptions(slots: SlotRow[]) {
  const withAll = (label: string, items: Option[]) => [
    { value: "all", label },
    ...unique(items),
  ]
  return {
    branch: withAll(
      "All branches",
      slots.map((s) => ({ value: s.branch.id, label: s.branch.name }))
    ),
    course: withAll(
      "All courses",
      slots.map((s) => ({ value: s.course.id, label: s.course.name }))
    ),
    grade: withAll(
      "All grades",
      slots.flatMap((s) =>
        s.course.grades.map((g) => ({ value: g.id, label: g.name }))
      )
    ),
    teacher: withAll(
      "All teachers",
      slots.flatMap((s) =>
        s.course.lecturers.map((l) => ({ value: l.id, label: l.fullName }))
      )
    ),
  }
}

export function usage(slots: SlotRow[]) {
  return {
    slots: slots.length,
    courses: new Set(slots.map((s) => s.course.id)).size,
    branches: new Set(slots.map((s) => s.branch.id)).size,
  }
}

export function sessionLinkLabel(s: SessionRow, modeLabel: string): string {
  if (s.status === "cancelled") return `${modeLabel} · link withdrawn`
  if (s.meetingProvider === "zoom") return `${modeLabel} · Zoom meeting`
  if (s.meetingProvider === "teams") return `${modeLabel} · Teams meeting`
  if (s.meetingProvider === "other") return `${modeLabel} · online meeting`
  return `${modeLabel} · no meeting provider`
}
