/**
 * What the verify, reject, void and cash dialogs check before they ask the server, as plain functions: the reason, money as whole cents, the allocator's
 * live total (E4: the lines must add up to the payment exactly), and the cash entry. The server stays the authority; these only stop a request that
 * cannot succeed and say why.
 */
import type { AllocationLine, CashPaymentInput, DefaultSplit, OpenItem } from "./types"

export const REASON_MIN = 3
export const REASON_MAX = 500
export const REFERENCE_MAX = 100

/** The reason as the server will read it (trimmed), or what is wrong with it. */
export function validateReason(text: string): { value: string; error: null } | { value: null; error: string } {
  const value = text.trim()
  if (value.length < REASON_MIN) return { value: null, error: `Give a reason of at least ${REASON_MIN} characters.` }
  if (value.length > REASON_MAX) return { value: null, error: `Keep the reason within ${REASON_MAX} characters.` }
  return { value, error: null }
}

/** Money text as whole cents: digits with at most two decimals, up to ten whole digits. Anything else is null. */
export function toCents(text: string): number | null {
  const t = text.trim()
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(t)) return null
  const [whole, frac = ""] = t.split(".")
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"))
}

/** Whole cents as money text with two decimals ("1250" → "12.50"). */
export function fromCents(cents: number): string {
  const sign = cents < 0 ? "-" : ""
  const abs = Math.abs(cents)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`
}

/** The text of each item's box, from the server's default split. Items the split does not touch start empty. */
export function draftFromSplit(items: OpenItem[], split: DefaultSplit | null): Record<string, string> {
  const draft: Record<string, string> = {}
  for (const i of items) draft[i.itemId] = ""
  for (const a of split?.allocations ?? []) draft[a.invoiceItemId] = a.amount
  return draft
}

export type AllocationCheck = {
  /** The lines to send: every box with a positive amount, in the order of the items. */
  lines: AllocationLine[]
  allocatedCents: number
  remainingCents: number
  /** A problem with one box, by item id. */
  rowErrors: Record<string, string>
  /** What stops the whole allocation, or null. */
  error: string | null
  canSubmit: boolean
}

/** Checks the boxes against what each item still owes and against the payment: every line within its item, and together exactly the payment (E4). */
export function allocationCheck(input: { paymentAmount: string; items: OpenItem[]; draft: Record<string, string> }): AllocationCheck {
  const total = toCents(input.paymentAmount)
  const rowErrors: Record<string, string> = {}
  const lines: AllocationLine[] = []
  let allocated = 0
  for (const item of input.items) {
    const text = (input.draft[item.itemId] ?? "").trim()
    if (text === "") continue
    const cents = toCents(text)
    if (cents === null) {
      rowErrors[item.itemId] = "Enter an amount such as 500 or 500.50."
      continue
    }
    if (cents === 0) continue
    const owed = toCents(item.outstanding) ?? 0
    if (cents > owed) {
      rowErrors[item.itemId] = `More than the ${fromCents(owed)} still owed on this item.`
      continue
    }
    lines.push({ invoiceItemId: item.itemId, amount: fromCents(cents) })
    allocated += cents
  }
  const remaining = (total ?? 0) - allocated
  let error: string | null = null
  if (total === null || total <= 0) error = "The payment amount is not a valid amount."
  else if (Object.keys(rowErrors).length > 0) error = "Fix the amounts marked above."
  else if (lines.length === 0) error = "Allocate the payment to at least one item."
  else if (remaining > 0) error = `${fromCents(remaining)} is still unallocated. A payment is allocated in full.`
  else if (remaining < 0) error = `The lines are ${fromCents(-remaining)} more than the payment.`
  return { lines, allocatedCents: allocated, remainingCents: remaining, rowErrors, error, canSubmit: error === null }
}

export type CashDraft = { studentId: string; branchId: string; amount: string; paidOn: string; referenceNo: string }

export type CashErrors = Partial<Record<"student" | "amount" | "paidOn" | "referenceNo", string>>

const isDay = (v: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

/** The cash form's own checks. `today` is the organization's day: money cannot have been received after it. */
export function validateCash(d: CashDraft, today: string): CashErrors {
  const errors: CashErrors = {}
  if (!d.studentId || !d.branchId) errors.student = "Choose the student."
  const cents = toCents(d.amount)
  if (cents === null) errors.amount = "Enter an amount such as 5000 or 5000.50."
  else if (cents <= 0) errors.amount = "The amount must be more than zero."
  if (d.paidOn.trim() !== "") {
    if (!isDay(d.paidOn.trim())) errors.paidOn = "Enter the day the cash was received."
    else if (d.paidOn.trim() > today) errors.paidOn = "Cash cannot have been received on a day that has not come."
  }
  if (d.referenceNo.trim().length > REFERENCE_MAX) errors.referenceNo = `Keep the reference within ${REFERENCE_MAX} characters.`
  return errors
}

/** The request of `POST /admin/payments/cash`: money in its exact form, empty optional fields left out. */
export function buildCashBody(d: CashDraft, lines: AllocationLine[]): CashPaymentInput {
  const cents = toCents(d.amount) ?? 0
  const body: CashPaymentInput = { studentId: d.studentId, branchId: d.branchId, amount: fromCents(cents), allocations: lines }
  if (d.paidOn.trim()) body.paidOn = d.paidOn.trim()
  if (d.referenceNo.trim()) body.referenceNo = d.referenceNo.trim()
  return body
}

/** What one cash entry is, apart from its operation id: if any of it changes, it is a different collection. */
const cashKey = (body: CashPaymentInput) => JSON.stringify([body.studentId, body.branchId, body.amount, body.paidOn ?? "", body.referenceNo ?? "", body.allocations.map((a) => [a.invoiceItemId, a.amount])])

export type CashOperation = { key: string; id: string }

/**
 * The operation id for a cash entry about to be sent. A retry of the same entry (an answer was lost, the person pressed again) keeps the id, so the server
 * returns the first receipt; an entry that was changed since the last attempt gets a fresh one, so it is a new collection and not a conflict.
 */
export function cashOperation(previous: CashOperation | null, body: CashPaymentInput, newId: () => string): CashOperation {
  const key = cashKey(body)
  return previous && previous.key === key ? previous : { key, id: newId() }
}

/** A cash request whose answer never came: the exact body and id that were sent, and the draft they were made from. */
export type UnresolvedCash = { signature: string; id: string; body: CashPaymentInput }

/** What the person has typed or chosen (not what the open invoices say now), so an edit can be told from a refresh. */
export const cashSignature = (form: unknown, manual: unknown): string => JSON.stringify([form, manual])

/**
 * The request to send again as it was: only while the draft is still the one it was made from. The open invoices may have moved since (the first try may
 * have gone through), so the body is never rebuilt from them; an edited draft is a new entry.
 */
export function resumeCash(unresolved: UnresolvedCash | null, signature: string): UnresolvedCash | null {
  return unresolved && unresolved.signature === signature ? unresolved : null
}

/** Whether a failed try leaves the question open: no answer at all (no status) or a 5xx may have been recorded; a 4xx is the server's final word. */
export const leavesCashUnresolved = (status: number | null): boolean => status === null || !isFinalRefusal(status)

/** What the form says when the server answered. A same-id retry can be answered with a payment that was voided after the first try. */
/** The payment whose receipt can be printed after recording cash; none when an earlier entry has since been voided. */
export const receiptInForce = (r: { payment: { id: string }; status?: string }) =>
  r.status === undefined || r.status === "verified" ? r.payment.id : undefined

export function cashDoneMessage(r: { receiptNo: string; status?: string }): string {
  if (r.status !== undefined && r.status !== "verified") {
    return `This entry was already recorded (receipt ${r.receiptNo}), and that payment has since been ${r.status.replace(/_/g, " ")}. Nothing new was charged. Start a new entry if the money is still to be collected.`
  }
  return `Cash recorded and verified. Receipt ${r.receiptNo} issued.`
}

/**
 * Whether asking again can change a refusal. A 4xx answer (someone else acted first, the payment is no longer pending, no permission) is the server's
 * final word; no answer at all (status 0, the network) and a 5xx may pass.
 */
export const isFinalRefusal = (status: number) => status >= 400 && status < 500
