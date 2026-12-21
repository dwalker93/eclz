/**
 * What the Adjust and Cancel dialogs check before asking the server, as plain functions. The server checks everything again and stays the authority:
 * these only save a round trip and say what is wrong next to the field.
 */
import { validateReason } from "@/hooks/payments/payment-form"
import type { AdjustLineInput, AdjustmentKind, InvoiceItem } from "./types"

export { REASON_MAX, REASON_MIN, validateReason as validateCancelReason } from "@/hooks/payments/payment-form"

export const DESCRIPTION_MAX = 200

export type AdjustDraft = {
  kind: AdjustmentKind
  /** A discount is typed as a positive amount ("500"). An adjustment is typed signed: "250" adds, "-250" reduces. */
  amount: string
  appliesToItemId: string
  description: string
  reason: string
}

export type AdjustErrors = Partial<Record<"amount" | "appliesToItemId" | "description" | "reason", string>>

export const emptyAdjustDraft: AdjustDraft = { kind: "adjustment", amount: "", appliesToItemId: "", description: "", reason: "" }

const AMOUNT = /^-?\d{1,10}(\.\d{1,2})?$/

/** Signed whole cents from money text, or null when it is not an amount the server accepts. "-0" and "0.00" are zero. */
export function signedCents(text: string): number | null {
  const t = text.trim()
  if (!AMOUNT.test(t)) return null
  const negative = t.startsWith("-")
  const [whole, frac = ""] = t.replace("-", "").split(".")
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, "0"))
  return negative ? -cents : cents
}

const toText = (cents: number) => `${cents < 0 ? "-" : ""}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, "0")}`

/** The charges a reduction may name: positive, still on the invoice, and of a kind a reduction applies to. */
export function reducibleItems(items: InvoiceItem[]): InvoiceItem[] {
  return items.filter(
    (i) =>
      i.cancelledAt === null &&
      Number(i.amount) > 0 &&
      (i.kind === "recurring_fee" || i.kind === "package_fee" || i.kind === "content" || i.kind === "adjustment")
  )
}

/** What is left of a charge a reduction can still take: its amount less the lines already applied to it (the server checks this the same way). */
export function remainingCents(target: InvoiceItem, items: InvoiceItem[]): number {
  const applied = items.filter((i) => i.appliesToItemId === target.id && i.cancelledAt === null).reduce((sum, i) => sum + (signedCents(i.amount) ?? 0), 0)
  return (signedCents(target.amount) ?? 0) + applied
}

/** The signed cents the draft will send: a discount is the typed amount made negative; an adjustment is as typed. Null when the amount is not valid. */
export function draftCents(draft: Pick<AdjustDraft, "kind" | "amount">): number | null {
  const cents = signedCents(draft.amount)
  if (cents === null) return null
  return draft.kind === "discount" ? -Math.abs(cents) : cents
}

/** Whether the line reduces what is owed, and so must name the charge it reduces. */
export const isReduction = (draft: Pick<AdjustDraft, "kind" | "amount">) => {
  const cents = draftCents(draft)
  return cents !== null && cents < 0
}

/** The request body for a draft, or what is wrong with each field. */
export function validateAdjust(
  draft: AdjustDraft,
  items: InvoiceItem[]
): { body: AdjustLineInput; errors: null } | { body: null; errors: AdjustErrors } {
  const errors: AdjustErrors = {}
  const typed = signedCents(draft.amount)
  if (typed === null) errors.amount = "Enter an amount like 500 or 250.50, with at most two decimals."
  else if (typed === 0) errors.amount = "The amount cannot be zero."
  else if (draft.kind === "discount" && typed < 0) errors.amount = "Type a discount as a positive amount; it is taken off for you."

  const cents = errors.amount ? null : draftCents(draft)
  const reduces = cents !== null && cents < 0
  const target = reducibleItems(items).find((i) => i.id === draft.appliesToItemId)
  if (reduces && !target) errors.appliesToItemId = "Choose the charge this reduces."
  if (reduces && target && cents !== null && -cents > remainingCents(target, items)) {
    errors.amount = `A reduction cannot be more than what is left of the charge it reduces (${toText(Math.max(0, remainingCents(target, items)))}).`
  }

  const description = draft.description.trim()
  if (description.length < 1) errors.description = "Describe the line."
  else if (description.length > DESCRIPTION_MAX) errors.description = `Keep the description within ${DESCRIPTION_MAX} characters.`

  const reason = validateReason(draft.reason)
  if (reason.error !== null) errors.reason = reason.error

  if (Object.keys(errors).length > 0 || cents === null || reason.value === null) return { body: null, errors }
  return {
    body: {
      kind: draft.kind,
      amount: toText(cents),
      // A charge that adds to the invoice names no other charge.
      ...(reduces ? { appliesToItemId: target!.id } : {}),
      description,
      reason: reason.value,
    },
    errors: null,
  }
}
