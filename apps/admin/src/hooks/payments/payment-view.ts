/**
 * What the payments register shows and asks for, as plain functions so it is tested without a browser: the list request, paging, the tabs and their
 * counts, the filter options and the wording of money, instants and bank accounts.
 */
import type { PaymentCounts, PaymentListParams, PaymentOptions, PaymentRow, PaymentStatus, PaymentTab } from "./types"

export const PAYMENT_PAGE_SIZE = 20
export const ALL = "all"

export type FilterOption = { value: string; label: string }

export const paymentTabs: PaymentTab[] = ["pending_verification", "verified", "rejected", "voided"]

export const statusLabels: Record<PaymentStatus, string> = {
  pending_verification: "Pending",
  verified: "Verified",
  rejected: "Rejected",
  voided: "Voided",
}

export const tabLabel = (tab: PaymentTab) => statusLabels[tab]

const applied = (v: string | undefined) => (v && v !== ALL ? v : null)

/** The query string of `GET /admin/payments` for a page: a filter that is "all" or empty is left out. A date is sent only as a whole day. */
export function paymentListQuery(p: PaymentListParams): URLSearchParams {
  const qs = new URLSearchParams({
    status: p.tab,
    limit: String(PAYMENT_PAGE_SIZE),
    offset: String(Math.max(0, p.page) * PAYMENT_PAGE_SIZE),
  })
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  const branch = applied(p.branchId)
  if (branch) qs.set("branchId", branch)
  const method = applied(p.methodId)
  if (method) qs.set("methodId", method)
  if (/^\d{4}-\d{2}-\d{2}$/.test(p.from)) qs.set("submittedFrom", p.from)
  if (/^\d{4}-\d{2}-\d{2}$/.test(p.to)) qs.set("submittedTo", p.to)
  return qs
}

/** Whether the search or a filter narrows the list. The tab is not a filter. */
export const hasActiveFilters = (p: Pick<PaymentListParams, "search" | "branchId" | "methodId" | "from" | "to">) =>
  p.search.trim().length > 0 || applied(p.branchId) !== null || applied(p.methodId) !== null || p.from !== "" || p.to !== ""

/** A range whose start is after its end finds nothing; say so instead of showing an empty register. */
export const dateRangeError = (from: string, to: string): string | null =>
  from !== "" && to !== "" && from > to ? "The first day is after the last day." : null

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / PAYMENT_PAGE_SIZE))

/** The page to show when the one asked for is past the last (a filter narrowed the list): the last page. 0-based. */
export const clampPage = (page: number, total: number) => Math.min(Math.max(0, page), pageCount(total) - 1)

/** "Showing 21–40 of 53": the first and last row of a page, 1-based; null when there are no rows. */
export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * PAYMENT_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The tab to move to for an arrow key, wrapping at the ends; null for any other key. */
export function nextTab(current: PaymentTab, key: string): PaymentTab | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null
  const i = paymentTabs.indexOf(current)
  const step = key === "ArrowRight" ? 1 : -1
  return paymentTabs[(i + step + paymentTabs.length) % paymentTabs.length] ?? null
}

/** The count on a tab, or null until the counts are known. */
export const tabCount = (counts: PaymentCounts | undefined, tab: PaymentTab) => (counts ? counts[tab] : null)

export const branchFilterOptions = (branches: PaymentOptions["branches"] | undefined): FilterOption[] => [
  { value: ALL, label: "All branches" },
  ...(branches ?? []).map((b) => ({ value: b.id, label: b.name })),
]

export const methodFilterOptions = (methods: PaymentOptions["methods"] | undefined): FilterOption[] => [
  { value: ALL, label: "All methods" },
  ...(methods ?? []).map((m) => ({ value: m.id, label: m.label })),
]

/** "LKR 1,000.00": a decimal text with thousands separators and two decimals. Anything that is not a number is shown as it came. */
export function formatMoney(amount: string): string {
  const n = Number(amount)
  if (!Number.isFinite(n)) return amount
  return `LKR ${new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`
}

/** An instant as a day and time in the organization's zone ("11 Dec 2026, 00:30"); the day alone when the zone is not known. */
export function formatInstant(iso: string | null | undefined, timeZone: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  try {
    return new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: timeZone ?? "UTC",
    }).format(d)
  } catch {
    return "—"
  }
}

/** How far along its life a payment is. A status only moves forward, so of two copies of one payment the further one is the newer. */
const PAYMENT_STAGE: Record<PaymentRow["status"], number> = { pending_verification: 0, verified: 1, rejected: 1, voided: 2 }

/**
 * Which copy of a payment to show: the row the sheet was opened with, or the one read for the detail (possibly a kept copy from an earlier read, when a
 * refresh failed). The one further along wins, the detail on a tie; a detail of another payment is ignored.
 */
export function newerPayment(row: PaymentRow, detail: PaymentRow | undefined): PaymentRow {
  if (!detail || detail.id !== row.id) return row
  return PAYMENT_STAGE[detail.status] >= PAYMENT_STAGE[row.status] ? detail : row
}

/** "BOC ····7890", the bank alone, or "—" for a payment with no bank account (cash). */
export function bankText(r: Pick<PaymentRow, "bankName" | "bankAccountEnd">): string {
  if (!r.bankName) return "—"
  return r.bankAccountEnd ? `${r.bankName} ····${r.bankAccountEnd}` : r.bankName
}

/** What an allocation line is for: its description, or the kind when it has none ("package fee"). */
export const itemText = (i: { description: string | null; kind: string }) => i.description?.trim() || i.kind.replace(/_/g, " ")
