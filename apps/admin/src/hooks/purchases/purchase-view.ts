import type { PurchaseFilters, PurchaseRow, SaleItem } from "./types"

export const PURCHASE_PAGE_SIZE = 20
export const PURCHASE_SEARCH_MAX = 100
/** The server answers nothing for a shorter name or number. */
export const STUDENT_SEARCH_MIN = 2

export const statusLabels = { pending: "Pending", paid: "Paid", cancelled: "Cancelled" } as const
export const channelLabels = { online: "Online", physical: "Physical" } as const
export const handoverLabels = {
  waiting: "Waiting for handover",
  done: "Handed over",
  reversed: "Payment reversed",
} as const

export const emptyFilters: PurchaseFilters = {
  search: "",
  status: "all",
  channel: "all",
  handover: "all",
  branchId: "all",
  from: "",
  to: "",
  page: 0,
}

export const rangeIsReversed = (from: string, to: string) => from !== "" && to !== "" && from > to

export function purchaseListQuery(f: PurchaseFilters) {
  const p = new URLSearchParams()
  const search = f.search.trim()
  if (search) p.set("q", search)
  for (const key of ["status", "channel", "handover", "branchId"] as const)
    if (f[key] !== "all") p.set(key, f[key])
  if (f.from) p.set("from", f.from)
  if (f.to) p.set("to", f.to)
  p.set("limit", String(PURCHASE_PAGE_SIZE))
  p.set("offset", String(f.page * PURCHASE_PAGE_SIZE))
  return p.toString()
}

export const isFiltered = (f: PurchaseFilters) =>
  f.search.trim() !== "" ||
  f.from !== "" ||
  f.to !== "" ||
  [f.status, f.channel, f.handover, f.branchId].some((v) => v !== "all")

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / PURCHASE_PAGE_SIZE))

export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * PURCHASE_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

export type HandoverState = "done" | "reversed" | "waiting" | "locked" | "none"

/** Where a purchase stands on handover. Only a book is handed over, and only once it is paid. */
export function handoverState(
  p: Pick<PurchaseRow, "channel" | "status" | "handedOverAt" | "paymentReversed">
): HandoverState {
  if (p.paymentReversed) return "reversed"
  if (p.handedOverAt) return "done"
  if (p.channel !== "physical" || p.status === "cancelled") return "none"
  return p.status === "paid" ? "waiting" : "locked"
}

export const whenText = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso))

/** The branches an item can be sold in, of those the person works in. */
export const saleBranches = (item: SaleItem | undefined, branches: { id: string; name: string }[]) =>
  item ? branches.filter((b) => item.branchIds.includes(b.id)) : []
