/**
 * What the commission rules screen shows and asks for, as plain functions so it is tested without a browser: the list request, paging, the tabs and their
 * counts, the cards, the wording of a rule's scope and rate, and the filter options.
 */
import type { LecturerRow } from "@/hooks/lecturers/types"
import type {
  CommissionCalcType,
  CommissionRuleListParams,
  CommissionRuleRow,
  CommissionRuleStatus,
  CommissionRuleSummary,
  CommissionRuleTab,
  CommissionScopeKind,
} from "./types"

export const COMMISSION_RULE_PAGE_SIZE = 20
export const ALL = "all"

export type FilterOption = { value: string; label: string }

export const ruleTabs: CommissionRuleTab[] = ["active", "scheduled", "ended", "all"]

export const statusLabels: Record<CommissionRuleStatus, string> = {
  active: "Active",
  scheduled: "Scheduled",
  ended: "Ended",
}

/** The tab text: the active one reads "Active now". */
export const tabLabel = (tab: CommissionRuleTab) =>
  tab === "active" ? "Active now" : tab === "all" ? "All rules" : statusLabels[tab]

export const calcTypeLabels: Record<CommissionCalcType, string> = {
  percent: "Percent",
  fixed_per_student_month: "Fixed per student-month",
}

export const calcTypeHints: Record<CommissionCalcType, string> = {
  percent: "The institute keeps a percentage of the commission base.",
  fixed_per_student_month: "The institute keeps a flat amount per enrolled student per month, never more than the base.",
}

export const scopeLabels: Record<CommissionScopeKind, string> = {
  course: "Course",
  subject_grade: "Subject + grade",
  subject: "Subject",
  default: "Lecturer default",
}

export const scopeHints: Record<CommissionScopeKind, string> = {
  course: "One course. It overrides every broader rule.",
  subject_grade: "One subject within one grade level.",
  subject: "Every course of the lecturer that teaches one subject.",
  default: "The fallback for every course the lecturer teaches.",
}

/** Most specific first: the order the server tries a lecturer's rules in. */
export const scopePrecedence: CommissionScopeKind[] = ["course", "subject_grade", "subject", "default"]

export const calcTypeOptions = (Object.keys(calcTypeLabels) as CommissionCalcType[]).map((value) => ({
  value,
  label: calcTypeLabels[value],
}))

export const scopeOptions = scopePrecedence.map((value) => ({ value, label: scopeLabels[value] }))

export const calcTypeFilterOptions: FilterOption[] = [{ value: ALL, label: "All calculations" }, ...calcTypeOptions]
export const scopeFilterOptions: FilterOption[] = [{ value: ALL, label: "All scopes" }, ...scopeOptions]

export const lecturerFilterOptions = (lecturers: Pick<LecturerRow, "id" | "fullName">[] | undefined): FilterOption[] => [
  { value: ALL, label: "All lecturers" },
  ...(lecturers ?? []).map((l) => ({ value: l.id, label: l.fullName })),
]

const applied = (v: string | undefined) => (v && v !== ALL ? v : null)

/** The query string of `GET /admin/commission-rules` for a page: a filter that is "all" or empty is left out, and so is the status on the "All rules" tab. */
/** The longest search the API accepts (`q` is at most 100 characters). */
export const COMMISSION_RULE_SEARCH_MAX = 100

export function commissionRuleListQuery(p: CommissionRuleListParams): URLSearchParams {
  const qs = new URLSearchParams({
    limit: String(COMMISSION_RULE_PAGE_SIZE),
    offset: String(Math.max(0, p.page) * COMMISSION_RULE_PAGE_SIZE),
  })
  // The server refuses a search longer than this; a longer one is cut rather than failing the whole list.
  const search = p.search.trim().slice(0, COMMISSION_RULE_SEARCH_MAX)
  if (search) qs.set("q", search)
  if (p.tab !== "all") qs.set("status", p.tab)
  const lecturer = applied(p.lecturerId)
  if (lecturer) qs.set("lecturerId", lecturer)
  const scope = applied(p.scope)
  if (scope) qs.set("scope", scope)
  const calc = applied(p.calcType)
  if (calc) qs.set("calcType", calc)
  return qs
}

/** Whether the search or a filter narrows the list. The tab is not a filter. */
export const hasActiveFilters = (p: Pick<CommissionRuleListParams, "search" | "lecturerId" | "scope" | "calcType">) =>
  p.search.trim().length > 0 || applied(p.lecturerId) !== null || applied(p.scope) !== null || applied(p.calcType) !== null

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / COMMISSION_RULE_PAGE_SIZE))

/** The page to show when the one asked for is past the last (a filter narrowed the list): the last page. 0-based. */
export const clampPage = (page: number, total: number) => Math.min(Math.max(0, page), pageCount(total) - 1)

/** "Showing 21–40 of 53": the first and last row of a page, 1-based; null when there are no rows. */
export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * COMMISSION_RULE_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The tab to move to for an arrow key, wrapping at the ends; null for any other key. */
export function nextTab(current: CommissionRuleTab, key: string): CommissionRuleTab | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null
  const i = ruleTabs.indexOf(current)
  const step = key === "ArrowRight" ? 1 : -1
  return ruleTabs[(i + step + ruleTabs.length) % ruleTabs.length] ?? null
}

/** The kind of scope a rule has, from the ids it names (the server sends no kind). */
export function scopeKindOf(r: Pick<CommissionRuleRow, "courseId" | "subjectId" | "gradeLevelId">): CommissionScopeKind {
  if (r.courseId) return "course"
  if (r.subjectId && r.gradeLevelId) return "subject_grade"
  if (r.subjectId) return "subject"
  return "default"
}

/** What a rule covers, in words: the course, "Maths · Grade 6", the subject, or every course. */
export function scopeText(r: Pick<CommissionRuleRow, "courseId" | "courseName" | "subjectId" | "subjectName" | "gradeLevelId" | "gradeLevelName">): string {
  switch (scopeKindOf(r)) {
    case "course":
      return r.courseName ?? "A course"
    case "subject_grade":
      return `${r.subjectName ?? "A subject"} · ${r.gradeLevelName ?? "a grade"}`
    case "subject":
      return r.subjectName ?? "A subject"
    default:
      return "Every course the lecturer teaches"
  }
}

/** A decimal text as an amount: whole numbers without decimals, otherwise two ("500", "500.50"). */
function amountText(value: string): string {
  const n = Number(value)
  if (!Number.isFinite(n)) return value
  return new Intl.NumberFormat("en-GB", {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(n)
}

/** The rate as written: "20%", "12.5%", "LKR 500 / student / month". */
export function rateText(calcType: CommissionCalcType, rate: string): string {
  if (calcType === "percent") return `${Number(rate)}%`
  return `LKR ${amountText(rate)} / student / month`
}

export type SummaryCard = {
  key: "active" | "percent" | "fixed" | "withoutRule"
  label: string
  hint: string
  /** Null until the counts are known. */
  value: number | null
  /** The card is a warning when its count is not zero. */
  warn?: boolean
}

/** The four cards over every rule. "Teaching with no rule" is the one that costs money when forgotten: such a lecturer accrues nothing. */
export function summaryCards(s: CommissionRuleSummary | undefined): SummaryCard[] {
  const without = s?.lecturersWithoutRule ?? null
  return [
    { key: "active", label: "Active now", hint: "Rules in force today", value: s?.active ?? null },
    { key: "percent", label: "Percent rules", hint: "A share of the commission base", value: s?.percent ?? null },
    { key: "fixed", label: "Fixed rules", hint: "A flat amount per student-month", value: s?.fixed ?? null },
    {
      key: "withoutRule",
      label: "Teaching with no rule",
      hint: "Lecturers with no rule active today earn the institute nothing",
      value: without,
      warn: without !== null && without > 0,
    },
  ]
}

/** The count on a tab, or null until the counts are known. */
export const tabCount = (s: CommissionRuleSummary | undefined, tab: CommissionRuleTab) =>
  s ? (tab === "all" ? s.total : s[tab]) : null
