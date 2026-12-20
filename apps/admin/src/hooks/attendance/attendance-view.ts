/**
 * What the attendance screen shows and asks for, as plain functions so it is tested without a browser: the list request, paging, the tabs and
 * their counts, the filter options, and the wording of days, times and a session's state.
 */
import type { AttendanceStatus, DeliveryMode, OptionCourse, SessionCounts, SessionListParams, SessionOptions, SessionRow, SessionTab } from "./types"

export const ATTENDANCE_PAGE_SIZE = 20
export const ALL = "all"

export type FilterOption = { value: string; label: string }

export const sessionTabs: SessionTab[] = ["today", "upcoming", "past", "cancelled"]

export const tabLabels: Record<SessionTab, string> = { today: "Today", upcoming: "Upcoming", past: "Past", cancelled: "Cancelled" }
export const tabLabel = (tab: SessionTab) => tabLabels[tab]

export const ATTENDANCE_STATUSES: AttendanceStatus[] = ["present", "late", "absent", "excused"]
export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = { present: "Present", late: "Late", absent: "Absent", excused: "Excused" }

export const deliveryLabels: Record<DeliveryMode, string> = { physical: "In person", online: "Online", hybrid: "Hybrid" }

const applied = (v: string | undefined) => (v && v !== ALL ? v : null)
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The query string of `GET /admin/attendance/sessions` for a page: a filter that is "all" or empty is left out. A date is sent only as a whole day. */
export function sessionListQuery(p: SessionListParams): URLSearchParams {
  const qs = new URLSearchParams({
    tab: p.tab,
    limit: String(ATTENDANCE_PAGE_SIZE),
    offset: String(Math.max(0, p.page) * ATTENDANCE_PAGE_SIZE),
  })
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  const branch = applied(p.branchId)
  if (branch) qs.set("branchId", branch)
  const course = applied(p.courseId)
  if (course) qs.set("courseId", course)
  if (DAY.test(p.from)) qs.set("from", p.from)
  if (DAY.test(p.to)) qs.set("to", p.to)
  return qs
}

/** Whether the search or a filter narrows the list. The tab is not a filter. */
export const hasActiveFilters = (p: Pick<SessionListParams, "search" | "branchId" | "courseId" | "from" | "to">) =>
  p.search.trim().length > 0 || applied(p.branchId) !== null || applied(p.courseId) !== null || p.from !== "" || p.to !== ""

/** A range whose start is after its end finds nothing; say so instead of showing an empty list. */
export const dateRangeError = (from: string, to: string): string | null =>
  from !== "" && to !== "" && from > to ? "The first day is after the last day." : null

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / ATTENDANCE_PAGE_SIZE))

/** The page to show when the one asked for is past the last (a filter narrowed the list): the last page. 0-based. */
export const clampPage = (page: number, total: number) => Math.min(Math.max(0, page), pageCount(total) - 1)

/** "Showing 21–40 of 53": the first and last row of a page, 1-based; null when there are no rows. */
export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * ATTENDANCE_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The tab to move to for an arrow key, wrapping at the ends; null for any other key. */
export function nextTab(current: SessionTab, key: string): SessionTab | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null
  const i = sessionTabs.indexOf(current)
  const step = key === "ArrowRight" ? 1 : -1
  return sessionTabs[(i + step + sessionTabs.length) % sessionTabs.length] ?? null
}

/** The count on a tab, or null until the counts are known. */
/** What the tab counts depend on: every filter except the tab and the page. Counts read under another key belong to another list and are not shown. */
export const countsKey = (p: Pick<SessionListParams, "search" | "branchId" | "courseId" | "from" | "to">) => JSON.stringify([p.search.trim(), p.branchId, p.courseId, p.from, p.to])

export const tabCount = (counts: SessionCounts | undefined, tab: SessionTab) => (counts ? counts[tab] : null)

export const branchFilterOptions = (branches: SessionOptions["branches"] | undefined): FilterOption[] => [
  { value: ALL, label: "All branches" },
  ...(branches ?? []).map((b) => ({ value: b.id, label: b.name })),
]

/** The courses a filter offers: those of the chosen branch when one is chosen. */
export const courseFilterOptions = (courses: OptionCourse[] | undefined, branchId: string): FilterOption[] => [
  { value: ALL, label: "All courses" },
  ...(courses ?? []).filter((c) => applied(branchId) === null || c.branchId === branchId).map((c) => ({ value: c.id, label: c.name })),
]

/** "09:00" from "09:00:00" or "09:00"; anything else is shown as it came. */
export const timeText = (t: string) => (/^\d{2}:\d{2}(:\d{2})?$/.test(t) ? t.slice(0, 5) : t)

export const timeRange = (s: Pick<SessionRow, "startsAt" | "endsAt">) => `${timeText(s.startsAt)}–${timeText(s.endsAt)}`

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "16 Dec 2026" from a calendar day, with no time zone involved; anything that is not a day is shown as it came. */
export function dayText(day: string): string {
  if (!DAY.test(day)) return day
  const [y, m, d] = day.split("-").map(Number) as [number, number, number]
  const month = MONTHS[m - 1]
  return month ? `${d} ${month} ${y}` : day
}

export type SessionPhase = "cancelled" | "future" | "open"

/** Whether a session can be marked: cancelled sessions and sessions of a later day cannot. `today` is the organization's day; null until known counts as not open. */
export function sessionPhase(s: { status: string; sessionDate: string }, today: string | null): SessionPhase | "unknown" {
  if (s.status === "cancelled") return "cancelled"
  if (today === null) return "unknown"
  return s.sessionDate > today ? "future" : "open"
}

export function phaseReason(phase: SessionPhase | "unknown", sessionDate: string): string | null {
  if (phase === "cancelled") return "This session is cancelled, so attendance cannot be marked."
  if (phase === "future") return `Attendance opens on ${dayText(sessionDate)}.`
  if (phase === "unknown") return "Waiting for the organization's day."
  return null
}

/** "12 of 20 marked": how much of the expected register is done. */
export const markedText = (s: Pick<SessionRow, "expected" | "unmarked">) => `${s.expected - s.unmarked} of ${s.expected} marked`
