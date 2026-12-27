/** What the receipts screens ask for and say, as plain functions so it is tested without a browser. */
import type { Account, ReceiptCheck, ReceiptFilters } from "./types"

export const RECEIPT_PAGE_SIZE = 20
export const RECEIPT_SEARCH_MAX = 100

export const statusLabels = { issued: "Issued", void: "Void" } as const

export const emptyFilters: ReceiptFilters = { search: "", status: "all", branchId: "all", from: "", to: "", page: 0 }

export const rangeIsReversed = (from: string, to: string) => from !== "" && to !== "" && from > to

export function receiptListQuery(f: ReceiptFilters) {
  const p = new URLSearchParams()
  const search = f.search.trim()
  if (search) p.set("q", search)
  if (f.status !== "all") p.set("status", f.status)
  if (f.branchId !== "all") p.set("branchId", f.branchId)
  if (f.from) p.set("from", f.from)
  if (f.to) p.set("to", f.to)
  p.set("limit", String(RECEIPT_PAGE_SIZE))
  p.set("offset", String(f.page * RECEIPT_PAGE_SIZE))
  return p.toString()
}

export const isFiltered = (f: ReceiptFilters) =>
  f.search.trim() !== "" || f.status !== "all" || f.branchId !== "all" || f.from !== "" || f.to !== ""

export const pageCount = (total: number) => Math.max(1, Math.ceil(total / RECEIPT_PAGE_SIZE))

export function shownRange(page: number, shown: number, total: number) {
  if (total === 0 || shown === 0) return null
  const from = page * RECEIPT_PAGE_SIZE + 1
  return { from, to: from + shown - 1, total }
}

/** The printable receipt, asked for by the receipt or by the payment it was issued for. */
export const printHref = (by: { receiptId: string } | { paymentId: string }) =>
  `/receipts/print?${new URLSearchParams("receiptId" in by ? { id: by.receiptId } : { payment: by.paymentId })}`

/** The API path for what the print page was opened with; null when it names nothing. */
export function printSource(params: { id?: string | string[]; payment?: string | string[] }) {
  if (typeof params.id === "string" && params.id) return `/admin/receipts/${encodeURIComponent(params.id)}`
  if (typeof params.payment === "string" && params.payment)
    return `/admin/receipts/by-payment/${encodeURIComponent(params.payment)}`
  return null
}

export function checkText(check: ReceiptCheck) {
  if (check.valid) return "The signature matches. This receipt is as it was issued."
  if (check.reason === "void") return "This receipt has been voided, so it is no longer valid."
  if (check.reason === "tampered")
    return "The records behind this receipt have changed since it was signed. Do not rely on it; tell an administrator."
  if (check.reason === "bad_signature")
    return "The signature does not match. Do not rely on this receipt; tell an administrator."
  return "No receipt was found for this code."
}

/** Name, contact and initials to show for the signed-in person. */
export function accountView(account: Account | undefined) {
  if (!account) return { name: "Signed in", contact: "", initials: "" }
  const name = account.name?.trim() ?? ""
  const contact = account.email || account.phone || ""
  const words = name.split(/\s+/).filter(Boolean)
  const picked = words.length > 1 ? [words[0]!, words.at(-1)!] : words.length === 1 ? words : contact ? [contact] : []
  return {
    name: name || contact || "Signed in",
    // Some accounts are named by their e-mail, which is not worth showing twice.
    contact: name && name !== contact ? contact : "",
    initials: picked.map((w) => Array.from(w)[0]!.toUpperCase()).join(""),
  }
}
