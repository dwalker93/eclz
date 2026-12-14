/**
 * What the fee exceptions screen shows and asks for, as plain functions so it is tested without a browser: the list request, paging, the tabs and their
 * counts, the cards, the wording of an exception's effect, and the filter options.
 */
import type { CourseRow } from "@/hooks/courses/types"
import type {
  DiscountType,
  FeeExceptionKind,
  FeeExceptionListParams,
  FeeExceptionRow,
  FeeExceptionStatus,
  FeeExceptionSummary,
} from "./types"

export const FEE_EXCEPTION_PAGE_SIZE = 20
export const ALL = "all"
/** The longest search the server accepts (`q`, 100 characters); the search box stops here so no request is sent that would be refused. */
export const FEE_EXCEPTION_SEARCH_MAX = 100

export type FilterOption = { value: string; label: string }

export const statusTabs: FeeExceptionStatus[] = ["active", "scheduled", "ended"]

export const statusLabels: Record<FeeExceptionStatus, string> = {
  active: "Active",
  scheduled: "Scheduled",
  ended: "Ended",
}

/** The tab text: the active one reads "Active now", as the screen always has. */
export const tabLabel = (status: FeeExceptionStatus) =>
  status === "active" ? "Active now" : statusLabels[status]

export const kindLabels: Record<FeeExceptionKind, string> = {
  alternate_option: "Alternate fee option",
  discount: "Discount",
}

export const discountTypeLabels: Record<DiscountType, string> = {
  percent: "Percentage",
  fixed: "Fixed amount",
}

export const kindFilterOptions: FilterOption[] = [
  { value: ALL, label: "All kinds" },
  { value: "discount", label: kindLabels.discount },
  { value: "alternate_option", label: kindLabels.alternate_option },
]

export const courseFilterOptions = (
  courses: (Pick<CourseRow, "id" | "name"> & { branch: { name: string } })[] | undefined
): FilterOption[] => [
  { value: ALL, label: "All courses" },
  ...(courses ?? []).map((c) => ({ value: c.id, label: `${c.name} · ${c.branch.name}` })),
]

const applied = (v: string | undefined) => (v && v !== ALL ? v : null)

/** The query string of `GET /admin/fee-exceptions` for a page: a filter that is "all" or empty is left out. */
export function feeExceptionListQuery(p: FeeExceptionListParams): URLSearchParams {
  const qs = new URLSearchParams({
    limit: String(FEE_EXCEPTION_PAGE_SIZE),
    offset: String(Math.max(0, p.page) * FEE_EXCEPTION_PAGE_SIZE),
  })
  const search = p.search.trim().slice(0, FEE_EXCEPTION_SEARCH_MAX)
  if (search) qs.set("q", search)
  for (const key of ["status", "courseId", "kind"] as const) {
    const v = applied(p[key])
    if (v) qs.set(key, v)
  }
  return qs
}

/** Whether the search or a filter narrows the list. The standing is a tab, not a filter. */
export const hasActiveFilters = (p: Pick<FeeExceptionListParams, "search" | "courseId" | "kind">) =>
  p.search.trim().length > 0 || applied(p.courseId) !== null || applied(p.kind) !== null

export const pageCount = (total: number) =>
  Math.max(1, Math.ceil(total / FEE_EXCEPTION_PAGE_SIZE))

/** The page to show when the one asked for is past the last (a filter narrowed the list): the last page. 0-based. */
export const clampPage = (page: number, total: number) =>
  Math.min(Math.max(0, page), pageCount(total) - 1)

/** "Showing 21–40 of 53": the first and last row of a page, 1-based; null when there are no rows. */
export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * FEE_EXCEPTION_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The tab to move to for an arrow key, wrapping at the ends; null for any other key. */
export function nextTab(current: FeeExceptionStatus, key: string): FeeExceptionStatus | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null
  const i = statusTabs.indexOf(current)
  const step = key === "ArrowRight" ? 1 : -1
  return statusTabs[(i + step + statusTabs.length) % statusTabs.length] ?? null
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

/** The discount as written: "10% off", "12.5% off", "LKR 500 off". */
export function discountText(type: DiscountType | null, value: string | null): string {
  if (!type || value === null) return "Discount"
  if (type === "percent") return `${Number(value)}% off`
  return `LKR ${amountText(value)} off`
}

/** What an exception does, in a line: the discount, or the fee option that replaces the enrolled one. */
export function effectText(
  e: Pick<FeeExceptionRow, "kind" | "alternateFeeName" | "discountType" | "discountValue">
): string {
  if (e.kind === "discount") return discountText(e.discountType, e.discountValue)
  return e.alternateFeeName ? `Alternate: ${e.alternateFeeName}` : "Alternate fee option"
}

export type SummaryCard = {
  key: "active" | "alternateOptions" | "discounts" | "notApplying"
  label: string
  hint: string
  /** Null until the counts are known. */
  value: number | null
}

/** The four cards over every exception the staff member may see. "Scheduled / ended" adds the two that are not applying today. */
export function summaryCards(s: FeeExceptionSummary | undefined): SummaryCard[] {
  return [
    { key: "active", label: "Active", hint: "Apply right now to enrolments", value: s?.active ?? null },
    { key: "alternateOptions", label: "Alternate options", hint: "Another fee option of the class", value: s?.alternateOptions ?? null },
    { key: "discounts", label: "Discounts", hint: "Percent or fixed amounts", value: s?.discounts ?? null },
    { key: "notApplying", label: "Scheduled / ended", hint: "Not applying today", value: s ? s.scheduled + s.ended : null },
  ]
}

/** The count on a tab, or null until the counts are known. */
export const tabCount = (s: FeeExceptionSummary | undefined, status: FeeExceptionStatus) =>
  s ? s[status] : null
