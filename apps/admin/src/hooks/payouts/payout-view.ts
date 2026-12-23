/** What the Teacher Payouts screen asks for and shows, as plain functions so it is tested without a browser. */
import { formatAmount } from "../fee-structures/fee-view"
import type { PayoutBlocker, PayoutEntry, PayoutListParams, PayoutRegister, PayoutTab } from "./types"

export const PAYOUT_PAGE_SIZE = 20
export const PAYOUT_SEARCH_MAX = 100

export const payoutTabs: PayoutTab[] = ["all", "draft", "approved", "paid"]
export const tabLabels: Record<PayoutTab, string> = { all: "All", draft: "Draft", approved: "Approved", paid: "Paid" }

/** A calendar day moved by whole days. */
export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

export const rangeIsReversed = (from: string, to: string) => from !== "" && to !== "" && from > to

/**
 * The query of `GET /admin/payouts`. The screen speaks in last days and the server stores the day after, so a range is moved on by one.
 */
export function payoutListQuery(p: PayoutListParams): URLSearchParams {
  const qs = new URLSearchParams({
    limit: String(PAYOUT_PAGE_SIZE),
    offset: String(Math.max(0, p.page) * PAYOUT_PAGE_SIZE),
  })
  const search = p.search.trim().slice(0, PAYOUT_SEARCH_MAX)
  if (search) qs.set("q", search)
  if (p.tab !== "all") qs.set("status", p.tab)
  if (p.from) qs.set("from", shiftDay(p.from, 1))
  if (p.to) qs.set("to", shiftDay(p.to, 1))
  return qs
}

export function tabCount(counts: PayoutRegister["counts"] | undefined, tab: PayoutTab): number | null {
  if (!counts) return null
  return tab === "all" ? counts.draft + counts.approved + counts.paid : counts[tab]
}

export function nextTab(current: PayoutTab, key: string): PayoutTab | null {
  if (key !== "ArrowLeft" && key !== "ArrowRight") return null
  const step = key === "ArrowRight" ? 1 : -1
  return payoutTabs[(payoutTabs.indexOf(current) + step + payoutTabs.length) % payoutTabs.length] ?? null
}

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / PAYOUT_PAGE_SIZE))

export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * PAYOUT_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

const dayText = (day: string, year: boolean) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    ...(year ? { year: "numeric" } : {}),
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`))

/** The days a payout covers, first to last: its stored end is the day after. */
export function periodText(periodStart: string, periodEnd: string): string {
  const last = shiftDay(periodEnd, -1)
  if (last <= periodStart) return dayText(periodStart, true)
  return `${dayText(periodStart, periodStart.slice(0, 4) !== last.slice(0, 4))} – ${dayText(last, true)}`
}

export const dayLabel = (day: string) => dayText(day, true)

/** "LKR 1,500.00", with a minus sign in front for money taken back. */
export function money(amount: string): string {
  const negative = amount.startsWith("-")
  const text = `LKR ${formatAmount(negative ? amount.slice(1) : amount)}`
  return negative ? `−${text}` : text
}

export const blockerText = (b: PayoutBlocker) =>
  b === "no_entries"
    ? "There are no unpaid earnings up to that day."
    : "Money taken back is at least as much as the earnings, so there is nothing to pay yet. It stays on the balance."

/** How an entry's commission was worked out. */
export function entryRuleText(e: Pick<PayoutEntry, "calcTypeApplied" | "rateApplied" | "sharePercentApplied" | "capped">): string {
  const rate =
    e.calcTypeApplied === "percent"
      ? `${Number(e.rateApplied)}% commission`
      : `${money(e.rateApplied)} per student-month`
  const share = Number(e.sharePercentApplied) === 100 ? "" : `, ${Number(e.sharePercentApplied)}% share`
  return `${rate}${share}${e.capped ? ", limited to the base" : ""}`
}

export type AccessState = "forbidden" | "module_off" | null

/** A refusal that trying again will not change. */
export function accessState(error: unknown): AccessState {
  const e = error as { status?: number; code?: string } | null
  if (!e) return null
  if (e.code === "module_disabled") return "module_off"
  return e.status === 403 ? "forbidden" : null
}
