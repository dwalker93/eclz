/** The create, mark as paid and discard forms: their checks and the bodies they send. */
import { fileProblem } from "@/lib/upload"
import { shiftDay } from "./payout-view"
import type { CreatePayoutBody } from "./types"

export const REFERENCE_MAX = 100
export const REASON_MAX = 300

export type CreateForm = {
  lecturerId: string
  /** The last day whose earnings are included. */
  lastDay: string
  /** Optional first day. */
  firstDay: string
}

export type CreateErrors = Partial<Record<keyof CreateForm, string>>

const isRealDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && shiftDay(v, 0) === v

export function validateCreate(f: CreateForm, today: string): CreateErrors {
  const errors: CreateErrors = {}
  if (!f.lecturerId) errors.lecturerId = "Choose a lecturer."
  if (!isRealDay(f.lastDay)) errors.lastDay = "Enter the last day to include."
  else if (f.lastDay > today) errors.lastDay = "The last day cannot be after today."
  if (f.firstDay) {
    if (!isRealDay(f.firstDay)) errors.firstDay = "Enter a real day, or leave it empty."
    else if (!errors.lastDay && f.firstDay > f.lastDay) errors.firstDay = "The first day cannot be after the last day."
  }
  return errors
}

export function createBody(f: CreateForm): CreatePayoutBody {
  return {
    lecturerId: f.lecturerId,
    periodEnd: shiftDay(f.lastDay, 1),
    ...(f.firstDay ? { periodStart: f.firstDay } : {}),
  }
}

/** `proof` is optional; it is sent when the form is saved. */
export type PaidForm = { reference: string; paidOn: string; proof?: File | null }
export type PaidErrors = Partial<Record<keyof PaidForm, string>>

export function validatePaid(f: PaidForm, today: string): PaidErrors {
  const errors: PaidErrors = {}
  const reference = f.reference.trim()
  if (!reference) errors.reference = "Enter the payment reference."
  else if (reference.length > REFERENCE_MAX) errors.reference = `Use at most ${REFERENCE_MAX} characters.`
  if (!isRealDay(f.paidOn)) errors.paidOn = "Enter the day it was paid."
  else if (f.paidOn > today) errors.paidOn = "The paid day cannot be in the future."
  const proof = f.proof ? fileProblem("payout_proof", f.proof) : undefined
  if (proof) errors.proof = proof
  return errors
}

export const paidBody = (f: PaidForm, proofFileId?: string) => ({
  paymentReference: f.reference.trim(),
  paidOn: f.paidOn,
  ...(proofFileId ? { proofFileId } : {}),
})

export const discardBody = (reason: string) => (reason.trim() ? { reason: reason.trim() } : {})
