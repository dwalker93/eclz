/**
 * What the exams register shows and asks for, as plain functions so it is tested without a browser: the list request, paging, the tabs and their counts,
 * and the wording of modes and settings.
 */
import { ALL } from "@/hooks/payments/payment-view"
import { formatInstant } from "@/hooks/payments/payment-view"
import type { AttemptScoring, ExamCounts, ExamListParams, ExamMode, ExamRow, ExamStatus, ExamTab, ResultsVisibility } from "./types"

export { ALL }

export const EXAM_PAGE_SIZE = 20
export const QUESTION_PAGE_SIZE = 20

export const examTabs: ExamTab[] = ["all", "draft", "published", "closed"]

export const statusLabels: Record<ExamTab, string> = { all: "All", draft: "Draft", published: "Published", closed: "Closed" }
export const tabLabel = (tab: ExamTab) => statusLabels[tab]

export const modeLabels: Record<ExamMode, string> = { online_mcq: "Online MCQ", paper: "Paper" }
export const scoringLabels: Record<AttemptScoring, string> = { best: "Best attempt", latest: "Latest attempt" }
export const visibilityLabels: Record<ResultsVisibility, string> = {
  immediate: "Immediately after submit",
  after_release: "After results are released",
  manual: "Manual release only",
}

const applied = (v: string | undefined) => (v && v !== ALL ? v : null)

/** The query string of `GET /admin/exams`: "all" and empty filters are left out. */
export function examListQuery(p: ExamListParams): URLSearchParams {
  const qs = new URLSearchParams({ limit: String(EXAM_PAGE_SIZE), offset: String(Math.max(0, p.page) * EXAM_PAGE_SIZE) })
  if (p.tab !== "all") qs.set("status", p.tab)
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  const mode = applied(p.mode)
  if (mode) qs.set("mode", mode)
  const course = applied(p.courseId)
  if (course) qs.set("courseId", course)
  const branch = applied(p.branchId)
  if (branch) qs.set("branchId", branch)
  return qs
}

/** The query string of `GET /admin/questions` for the picker. */
export function questionListQuery(lecturerId: string, search: string, page: number): URLSearchParams {
  const qs = new URLSearchParams({ lecturerId, limit: String(QUESTION_PAGE_SIZE), offset: String(Math.max(0, page) * QUESTION_PAGE_SIZE) })
  const q = search.trim().slice(0, 100)
  if (q) qs.set("q", q)
  return qs
}

type Filters = Pick<ExamListParams, "search" | "mode" | "courseId" | "branchId">

/** Whether the search or a filter narrows the list. The tab is not a filter. */
export const hasActiveFilters = (p: Filters) =>
  p.search.trim().length > 0 || applied(p.mode) !== null || applied(p.courseId) !== null || applied(p.branchId) !== null

export const pageCount = (total: number, size = EXAM_PAGE_SIZE) => Math.max(1, Math.ceil(total / size))

/** The page to show when the one asked for is past the last: the last page. 0-based. */
export const clampPage = (page: number, total: number, size = EXAM_PAGE_SIZE) => Math.min(Math.max(0, page), pageCount(total, size) - 1)

/** "Showing 21–40 of 53": the first and last row of a page, 1-based; null when there are no rows. */
export function shownRange(page: number, shown: number, total: number, size = EXAM_PAGE_SIZE) {
  if (total === 0 || shown === 0) return null
  const from = page * size + 1
  return { from, to: from + shown - 1, total }
}

/** The tab to move to for an arrow key, wrapping at the ends; null for any other key. */
export function nextTab(current: ExamTab, key: string): ExamTab | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null
  const i = examTabs.indexOf(current)
  const step = key === "ArrowRight" ? 1 : -1
  return examTabs[(i + step + examTabs.length) % examTabs.length] ?? null
}

/** The count on a tab, or null until the counts are known. "All" is every standing together. */
export function tabCount(counts: ExamCounts | undefined, tab: ExamTab): number | null {
  if (!counts) return null
  if (tab === "all") return Object.values(counts).reduce((a, b) => a + b, 0)
  return counts[tab]
}

/** When an exam takes place: an online exam's window, or a paper exam's date. */
export function whenText(e: Pick<ExamRow, "mode" | "opensAt" | "closesAt" | "examDate">, timeZone: string | null, formatDay: (day: string) => string): string {
  if (e.mode === "paper") return e.examDate ? formatDay(e.examDate) : "No date"
  if (!e.opensAt || !e.closesAt) return "No window"
  return `${formatInstant(e.opensAt, timeZone)} to ${formatInstant(e.closesAt, timeZone)}`
}

/** What the exam is attached to, in a line: the course names, with how many more when long. */
export function coursesText(courses: { name: string }[], show = 2): string {
  if (courses.length === 0) return "No course"
  const names = courses.slice(0, show).map((c) => c.name)
  return courses.length > show ? `${names.join(", ")} +${courses.length - show}` : names.join(", ")
}

/** What each button may do for an exam in this standing. Publishing and closing are the lecturer's own and staff's, whoever can manage the exam. */
export function examActions(status: ExamStatus, mode: ExamMode, questionCount: number) {
  return {
    editQuestions: status === "draft" && mode === "online_mcq",
    publish: status === "draft" && (mode === "paper" || questionCount > 0),
    close: status === "published",
  }
}
