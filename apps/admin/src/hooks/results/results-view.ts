/** What the results directory and sheets show, as plain functions. */
import type { ResultDetail, ResultSource, ResultState, RosterExam, RosterParams, RosterRow, RosterSummary } from "./types"

export const RESULT_PAGE_SIZE = 20
export const ALL = "all"

export const stateLabels: Record<ResultState, string> = { released: "Released", unreleased: "Not released", not_entered: "Not entered" }
export const sourceLabels: Record<ResultSource, string> = { attempt: "From attempts", manual: "Entered by hand", manual_override: "Changed by hand" }
export const visibilityLabels: Record<RosterExam["resultsVisibility"], string> = {
  immediate: "Students see their score as soon as it exists, marked provisional until release",
  after_release: "Students see results only after release",
  manual: "Students see results only after release, which is done by hand",
}

const applied = (v: string) => (v && v !== ALL ? v : null)

/** The query string of `GET /admin/exam-results/:examId`: "all" and empty filters are left out. */
export function rosterQuery(p: RosterParams): URLSearchParams {
  const qs = new URLSearchParams({ limit: String(RESULT_PAGE_SIZE), offset: String(Math.max(0, p.page) * RESULT_PAGE_SIZE) })
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  for (const [key, value] of [["courseId", p.courseId], ["branchId", p.branchId], ["state", p.state], ["source", p.source]] as const) {
    const v = applied(value)
    if (v) qs.set(key, v)
  }
  return qs
}

export const hasActiveFilters = (p: Pick<RosterParams, "search" | "courseId" | "branchId" | "state" | "source">) =>
  p.search.trim().length > 0 || [p.courseId, p.branchId, p.state, p.source].some((v) => applied(v) !== null)

/** How many exams the picker asks for at a time; more are found by searching the title. */
export const EXAM_PICKER_LIMIT = 50

/** "40 / 50", or just the marks when the total is not known; "–" before anything is entered. */
export function marksText(marks: string | null, max: string | null): string {
  if (marks === null) return "–"
  return max ? `${marks} / ${max}` : marks
}

/** The query string of `GET /admin/exams` for the exam picker: published and closed exams only, searched on the title. */
export function examPickerQuery(search: string): URLSearchParams {
  const qs = new URLSearchParams({ started: "true", limit: String(EXAM_PICKER_LIMIT) })
  const q = search.trim().slice(0, 100)
  if (q) qs.set("q", q)
  return qs
}

/**
 * What each button may do for the exam on screen. Marks are entered by hand for a paper exam once it is published; an online exam's results come from
 * the attempts. An exam is closed by hand while published, and its results released once closed and only if some are waiting.
 */
export function resultActions(exam: Pick<RosterExam, "mode" | "status">, summary: Pick<RosterSummary, "entered" | "released">, canRelease: boolean) {
  return {
    enterMarks: exam.mode === "paper" && exam.status !== "draft",
    close: exam.status === "published",
    release: exam.status === "closed" && canRelease && summary.entered - summary.released > 0,
    waiting: summary.entered - summary.released,
  }
}

/** Whether a result can be changed by hand through the override: an online result that has been released. */
export const canOverride = (exam: Pick<RosterExam, "mode">, state: ResultState) => exam.mode === "online_mcq" && state === "released"

/**
 * The roster row brought up to date with the result read for it: the marks, grade, remarks, source and release state of the result that exists now, or
 * not entered when there is none. The register row it was opened from can be older (another person entered or released it meanwhile), and the header,
 * the action gates and the marks form all start from this.
 */
export function currentRow(row: RosterRow, detail: Pick<ResultDetail, "result"> | undefined): RosterRow {
  if (!detail) return row
  const r = detail.result
  if (!r) return { ...row, marks: null, grade: null, remarks: null, source: null, releasedAt: null, state: "not_entered" }
  return { ...row, marks: r.marks, grade: r.grade, remarks: r.remarks, source: r.source, releasedAt: r.releasedAt, state: r.releasedAt ? "released" : "unreleased" }
}
