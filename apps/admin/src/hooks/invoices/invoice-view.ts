/**
 * What the invoices register shows and asks for, as plain functions so it is tested without a browser: the list request, paging, the tabs and their
 * counts, how an invoice's items read (a discount under the fee it reduces) and the wording of standings.
 */
import { ALL } from "@/hooks/payments/payment-view"
import type { FilterOption } from "@/hooks/payments/payment-view"
import type { InvoiceCounts, InvoiceInstallment, InvoiceItem, InvoiceListParams, InvoiceStatus, InvoiceTab } from "./types"

export { ALL }
export type { FilterOption }

export const INVOICE_PAGE_SIZE = 20

export const invoiceTabs: InvoiceTab[] = ["all", "pending", "partial", "overdue", "paid", "waived", "cancelled"]

export const statusLabels: Record<InvoiceTab, string> = {
  all: "All",
  pending: "Pending",
  partial: "Partial",
  overdue: "Overdue",
  paid: "Paid",
  waived: "Waived",
  cancelled: "Cancelled",
}

export const tabLabel = (tab: InvoiceTab) => statusLabels[tab]

const applied = (v: string | undefined) => (v && v !== ALL ? v : null)
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v)

/** The query string of `GET /admin/invoices` for a page: "all" and empty filters are left out, and a day is sent only as a whole day. */
export function invoiceListQuery(p: InvoiceListParams): URLSearchParams {
  const qs = new URLSearchParams({
    limit: String(INVOICE_PAGE_SIZE),
    offset: String(Math.max(0, p.page) * INVOICE_PAGE_SIZE),
  })
  if (p.tab !== "all") qs.set("status", p.tab)
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  const branch = applied(p.branchId)
  if (branch) qs.set("branchId", branch)
  if (isDay(p.issuedFrom)) qs.set("issuedFrom", p.issuedFrom)
  if (isDay(p.issuedTo)) qs.set("issuedTo", p.issuedTo)
  if (isDay(p.dueFrom)) qs.set("dueFrom", p.dueFrom)
  if (isDay(p.dueTo)) qs.set("dueTo", p.dueTo)
  return qs
}

type Filters = Pick<InvoiceListParams, "search" | "branchId" | "issuedFrom" | "issuedTo" | "dueFrom" | "dueTo">

/** Whether the search or a filter narrows the list. The tab is not a filter. */
export const hasActiveFilters = (p: Filters) =>
  p.search.trim().length > 0 ||
  applied(p.branchId) !== null ||
  p.issuedFrom !== "" ||
  p.issuedTo !== "" ||
  p.dueFrom !== "" ||
  p.dueTo !== ""

/** A range whose start is after its end finds nothing; say so instead of showing an empty register. */
export const dateRangeError = (from: string, to: string, what: string): string | null =>
  from !== "" && to !== "" && from > to ? `The first ${what} day is after the last.` : null

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / INVOICE_PAGE_SIZE))

/** The page to show when the one asked for is past the last (a filter narrowed the list): the last page. 0-based. */
export const clampPage = (page: number, total: number) => Math.min(Math.max(0, page), pageCount(total) - 1)

/** "Showing 21–40 of 53": the first and last row of a page, 1-based; null when there are no rows. */
export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * INVOICE_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The tab to move to for an arrow key, wrapping at the ends; null for any other key. */
export function nextTab(current: InvoiceTab, key: string): InvoiceTab | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null
  const i = invoiceTabs.indexOf(current)
  const step = key === "ArrowRight" ? 1 : -1
  return invoiceTabs[(i + step + invoiceTabs.length) % invoiceTabs.length] ?? null
}

/** The count on a tab, or null until the counts are known. "All" is every standing together. */
export function tabCount(counts: InvoiceCounts | undefined, tab: InvoiceTab): number | null {
  if (!counts) return null
  if (tab === "all") return Object.values(counts).reduce((a, b) => a + b, 0)
  return counts[tab]
}

/** What the tab counts depend on: every filter except the tab and the page (the server counts each standing for the same search, branch and dates). */
export function countsKey(f: { search: string; branchId: string; issuedFrom: string; issuedTo: string; dueFrom: string; dueTo: string }): string {
  return JSON.stringify([f.search, f.branchId, f.issuedFrom, f.issuedTo, f.dueFrom, f.dueTo])
}

/**
 * The counts to show: the settled answer's own; while another page or tab loads, the last settled counts if they were for the same filters; and nothing
 * (not another filter set's numbers) while a changed filter loads.
 */
export function visibleCounts(
  settled: InvoiceCounts | undefined,
  last: { key: string; counts: InvoiceCounts } | null,
  key: string,
): InvoiceCounts | undefined {
  if (settled) return settled
  return last && last.key === key ? last.counts : undefined
}

/** What an item is called: its description, or its kind when it has none ("package fee"). */
export const itemText = (i: Pick<InvoiceItem, "description" | "kind">) => i.description?.trim() || i.kind.replace(/_/g, " ")

/** One charge with the reductions that name it, in the order they were made. */
export type ItemGroup = { item: InvoiceItem; reductions: InvoiceItem[] }

/**
 * The invoice's items for display: each charge followed by the discounts and negative adjustments that reduce it. Only a reduction (a negative amount) of a
 * charge (a positive amount) on the invoice is tucked under it. Everything else stands as a line of its own, so a positive adjustment that names another item
 * is still a charge with its own reductions, and a reduction whose charge is missing is not hidden.
 */
export function groupItems(items: InvoiceItem[]): ItemGroup[] {
  const positive = new Set(items.filter((i) => Number(i.amount) > 0).map((i) => i.id))
  const reducing = (i: InvoiceItem) => Number(i.amount) < 0 && i.appliesToItemId !== null && positive.has(i.appliesToItemId)
  return items.filter((i) => !reducing(i)).map((item) => ({ item, reductions: items.filter((r) => reducing(r) && r.appliesToItemId === item.id) }))
}

/** The standing of an installment, in words. */
export const installmentLabel = (s: InvoiceInstallment["status"]) => statusLabels[s]

/** Whether the invoice can still be corrected: a cancelled invoice has no actions. */
export const isAdjustable = (status: InvoiceStatus) => status !== "cancelled"

/** Cancelling is offered only while no active payment is on the invoice; the server refuses it otherwise (`invoice_has_payments`). */
export const hasActivePayments = (payments: { allocated: string }[]) => payments.some((p) => Number(p.allocated) > 0)
