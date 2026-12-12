import { isCalendarDay, parseAmount } from "@/hooks/courses/program-form"
import type { FeeBillingType, FeeFrequency } from "@/lib/courses-data"
import type { FeeRateRow, FeeStructureEdit, FeeStructureInput, FeeStructureRow, InstallmentEdit, InstallmentInput, InstallmentOptionRow, OverdueAction, RateInput } from "./types"

export const FEE_NAME_MAX = 120
export const ACCESS_MONTHS_MAX = 600
export const GRACE_DAYS_MAX = 365
export const INSTALLMENTS_MAX = 60
export const INTERVAL_DAYS_MAX = 366

const tidy = (v: string) => v.trim().replace(/\s+/g, " ")

/** A whole number in a range, or null when blank. `undefined` means the text is not such a number. */
function whole(v: string, min: number, max: number): number | null | undefined {
  const t = v.trim()
  if (!t) return null
  if (!/^\d+$/.test(t)) return undefined
  const n = Number(t)
  return n >= min && n <= max ? n : undefined
}

/** A percent as the decimal text the server stores: up to three digits and two decimals. `undefined` when it is not one or is out of range. */
export function parsePercent(v: string, max: number, maxInclusive: boolean): string | undefined {
  const t = v.trim()
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return undefined
  const n = Number(t)
  if (maxInclusive ? n > max : n >= max) return undefined
  return n.toFixed(2)
}

/* ---------- installment plan ---------- */

export type PlanFormState = { name: string; installmentCount: string; downPaymentPercent: string; intervalDays: string; surchargePercent: string }
export type PlanFormErrors = Partial<Record<keyof PlanFormState, string>>

export function planFormFrom(plan?: InstallmentOptionRow | null): PlanFormState {
  return {
    name: plan?.name ?? "2 installments",
    installmentCount: String(plan?.installmentCount ?? 2),
    downPaymentPercent: plan ? String(Number(plan.downPaymentPercent)) : "50",
    intervalDays: String(plan?.intervalDays ?? 30),
    surchargePercent: plan ? String(Number(plan.surchargePercent)) : "0",
  }
}

export function parsePlanForm(f: PlanFormState): { ok: true; input: InstallmentInput } | { ok: false; errors: PlanFormErrors } {
  const errors: PlanFormErrors = {}
  const name = tidy(f.name)
  if (!name) errors.name = "Give the installment option a name."
  else if (name.length > FEE_NAME_MAX) errors.name = `The name is at most ${FEE_NAME_MAX} characters.`
  const count = whole(f.installmentCount, 2, INSTALLMENTS_MAX)
  if (count === null || count === undefined) errors.installmentCount = `Use 2 to ${INSTALLMENTS_MAX} installments.`
  const down = parsePercent(f.downPaymentPercent, 100, false)
  if (down === undefined) errors.downPaymentPercent = "Down payment is 0 or more and under 100%, with at most two decimals."
  const interval = whole(f.intervalDays, 1, INTERVAL_DAYS_MAX)
  if (interval === null || interval === undefined) errors.intervalDays = `The interval is a whole number of days from 1 to ${INTERVAL_DAYS_MAX}.`
  const surcharge = parsePercent(f.surchargePercent, 999.99, true)
  if (surcharge === undefined) errors.surchargePercent = "Surcharge is 0 or more, with at most two decimals."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, input: { name, installmentCount: count!, downPaymentPercent: down!, intervalDays: interval!, surchargePercent: surcharge! } }
}

/** Only what changed when editing a plan; an empty object when nothing did. */
export function parsePlanEdit(f: PlanFormState, original: InstallmentOptionRow): { ok: true; input: InstallmentEdit } | { ok: false; errors: PlanFormErrors } {
  const r = parsePlanForm(f)
  if (!r.ok) return r
  const p = r.input
  const input: InstallmentEdit = {
    ...(p.name !== original.name ? { name: p.name } : {}),
    ...(p.installmentCount !== original.installmentCount ? { installmentCount: p.installmentCount } : {}),
    ...(Number(p.downPaymentPercent) !== Number(original.downPaymentPercent) ? { downPaymentPercent: p.downPaymentPercent } : {}),
    ...(p.intervalDays !== original.intervalDays ? { intervalDays: p.intervalDays } : {}),
    ...(Number(p.surchargePercent) !== Number(original.surchargePercent) ? { surchargePercent: p.surchargePercent } : {}),
  }
  return { ok: true, input }
}

/* ---------- a new rate ---------- */

export type RateFormState = { gradeLevelId: string; amount: string; effectiveFrom: string }
export type RateFormErrors = Partial<Record<keyof RateFormState, string>>

/** The calendar day after `day` (YYYY-MM-DD), by calendar arithmetic only: no time zone is involved. */
export function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

/**
 * The first day a new rate for this grade ("" is all grades) can start: today, or the day after the latest start among that grade's rates. The server refuses a
 * start on or before any existing start for the same grade (ended or scheduled ones included), so a fee that already has a rate from today could never take
 * the default date.
 */
export function suggestedRateStart(rates: FeeRateRow[], gradeLevelId: string, today: string): string {
  let latest: string | null = null
  for (const r of rates) if ((r.gradeLevelId ?? "") === gradeLevelId && (latest === null || r.effectiveFrom > latest)) latest = r.effectiveFrom
  return latest !== null && latest >= today ? nextDay(latest) : today
}

export function rateFormFrom(today: string, rates: FeeRateRow[] = [], gradeLevelId = ""): RateFormState {
  return { gradeLevelId, amount: "", effectiveFrom: suggestedRateStart(rates, gradeLevelId, today) }
}

/** `today` is only for the first check; the server decides what today is and checks every rule again. */
export function parseRateForm(f: RateFormState, today: string): { ok: true; input: RateInput } | { ok: false; errors: RateFormErrors } {
  const errors: RateFormErrors = {}
  const amount = parseAmount(f.amount)
  if (!f.amount.trim()) errors.amount = "Enter the new amount."
  else if (amount === undefined) errors.amount = "The amount is above zero with at most two decimals."
  if (!f.effectiveFrom) errors.effectiveFrom = "Choose when the rate takes effect."
  else if (!isCalendarDay(f.effectiveFrom)) errors.effectiveFrom = "Enter a real date."
  else if (f.effectiveFrom < today) errors.effectiveFrom = "A rate cannot start in the past."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, input: { gradeLevelId: f.gradeLevelId || null, amount: amount!, effectiveFrom: f.effectiveFrom } }
}

/* ---------- a new fee structure ---------- */

export type FeeFormState = {
  courseId: string
  /** Blank means the whole course. */
  intakeId: string
  name: string
  billingType: FeeBillingType
  frequency: FeeFrequency
  accessDurationMonths: string
  isDefault: boolean
  /** Blank means the organization's setting applies. */
  overdueGraceDays: string
  /** Blank means the organization's setting applies. */
  overdueAction: OverdueAction | ""
  rateAmount: string
  /** Blank means all grades. */
  rateGradeId: string
  rateFrom: string
  offerInstallments: boolean
  plan: PlanFormState
}
export type FeeFormErrors = Partial<Record<Exclude<keyof FeeFormState, "plan">, string>> & { plan?: PlanFormErrors }

export function emptyFeeForm(today: string, courseId = ""): FeeFormState {
  return {
    courseId,
    intakeId: "",
    name: "",
    billingType: "recurring",
    frequency: "monthly",
    accessDurationMonths: "",
    isDefault: false,
    overdueGraceDays: "",
    overdueAction: "",
    rateAmount: "",
    rateGradeId: "",
    rateFrom: today,
    offerInstallments: false,
    plan: planFormFrom(),
  }
}

function overdueOf(f: { overdueGraceDays: string; overdueAction: string }, errors: Record<string, string>) {
  const grace = whole(f.overdueGraceDays, 0, GRACE_DAYS_MAX)
  if (grace === undefined) errors.overdueGraceDays = `Grace days are a whole number from 0 to ${GRACE_DAYS_MAX}, or leave it blank.`
  return grace ?? null
}

/** Checks the new-structure form and returns what to send. The server checks everything again, and knows what the form cannot (branch access, grades). */
export function parseFeeForm(f: FeeFormState, today: string): { ok: true; input: FeeStructureInput } | { ok: false; errors: FeeFormErrors } {
  const errors: FeeFormErrors = {}
  const e = errors as Record<string, string>
  const recurring = f.billingType === "recurring"
  const name = tidy(f.name)
  if (!f.courseId) errors.courseId = "Select the course or class this fee belongs to."
  if (!name) errors.name = "Fee structure name is required."
  else if (name.length > FEE_NAME_MAX) errors.name = `The name is at most ${FEE_NAME_MAX} characters.`
  const months = recurring ? null : whole(f.accessDurationMonths, 1, ACCESS_MONTHS_MAX)
  if (months === undefined) errors.accessDurationMonths = `Access is a whole number of months from 1 to ${ACCESS_MONTHS_MAX}, or leave it blank for lifetime access.`
  const grace = overdueOf(f, e)
  const amount = parseAmount(f.rateAmount)
  if (!f.rateAmount.trim()) errors.rateAmount = "A rate amount is required."
  else if (amount === undefined) errors.rateAmount = "The rate is above zero with at most two decimals."
  if (!f.rateFrom) errors.rateFrom = "Choose when the rate takes effect."
  else if (!isCalendarDay(f.rateFrom)) errors.rateFrom = "Enter a real date."
  else if (f.rateFrom < today) errors.rateFrom = "A rate cannot start in the past."
  let plans: InstallmentInput[] = []
  if (!recurring && f.offerInstallments) {
    const p = parsePlanForm(f.plan)
    if (p.ok) plans = [p.input]
    else errors.plan = p.errors
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    input: {
      courseId: f.courseId,
      intakeId: f.intakeId || null,
      name,
      billingType: f.billingType,
      frequency: recurring ? f.frequency : null,
      accessDurationMonths: months ?? null,
      isDefault: f.isDefault,
      overdueGraceDays: grace,
      overdueAction: f.overdueAction || null,
      rate: { amount: amount!, gradeLevelId: f.rateGradeId || null, effectiveFrom: f.rateFrom },
      installmentOptions: plans,
    },
  }
}

/* ---------- editing a structure ---------- */

export type FeeEditState = {
  name: string
  billingType: FeeBillingType
  frequency: FeeFrequency
  accessDurationMonths: string
  isDefault: boolean
  isActive: boolean
  overdueGraceDays: string
  overdueAction: OverdueAction | ""
}
export type FeeEditErrors = Partial<Record<keyof FeeEditState, string>>

export function feeEditFrom(s: FeeStructureRow): FeeEditState {
  return {
    name: s.name,
    billingType: s.billingType,
    frequency: s.frequency ?? "monthly",
    accessDurationMonths: s.accessDurationMonths === null ? "" : String(s.accessDurationMonths),
    isDefault: s.isDefault,
    isActive: s.isActive,
    overdueGraceDays: s.overdueGraceDays === null ? "" : String(s.overdueGraceDays),
    overdueAction: s.overdueAction ?? "",
  }
}

/** True when saving this edit would take the default away from a structure that has it: turning off Active drops the default, and the course is left without one. */
export function losesDefault(f: FeeEditState, original: FeeStructureRow): boolean {
  return original.isDefault && !f.isActive
}

/**
 * Checks the edit form and returns only the fields that changed (the course, intake and rates are not edited here). Billing type and frequency are
 * sent only when they changed, so a structure in use can still be renamed. An edit that changes nothing gives an empty object.
 */
export function parseFeeEdit(f: FeeEditState, original: FeeStructureRow): { ok: true; input: FeeStructureEdit } | { ok: false; errors: FeeEditErrors } {
  const errors: FeeEditErrors = {}
  const e = errors as Record<string, string>
  const recurring = f.billingType === "recurring"
  const name = tidy(f.name)
  if (!name) errors.name = "Fee structure name is required."
  else if (name.length > FEE_NAME_MAX) errors.name = `The name is at most ${FEE_NAME_MAX} characters.`
  const months = recurring ? null : whole(f.accessDurationMonths, 1, ACCESS_MONTHS_MAX)
  if (months === undefined) errors.accessDurationMonths = `Access is a whole number of months from 1 to ${ACCESS_MONTHS_MAX}, or leave it blank for lifetime access.`
  const grace = overdueOf(f, e)
  if (f.isDefault && !f.isActive) errors.isDefault = "An inactive fee option cannot be the default."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  const nextFrequency = recurring ? f.frequency : null
  const typeChanged = f.billingType !== original.billingType || nextFrequency !== original.frequency
  const nextAction = f.overdueAction || null
  return {
    ok: true,
    input: {
      ...(name !== original.name ? { name } : {}),
      ...(typeChanged ? { billingType: f.billingType, frequency: nextFrequency } : {}),
      ...((months ?? null) !== original.accessDurationMonths ? { accessDurationMonths: months ?? null } : {}),
      ...(grace !== original.overdueGraceDays ? { overdueGraceDays: grace } : {}),
      ...(nextAction !== original.overdueAction ? { overdueAction: nextAction } : {}),
      ...(f.isDefault !== original.isDefault ? { isDefault: f.isDefault } : {}),
      ...(f.isActive !== original.isActive ? { isActive: f.isActive } : {}),
    },
  }
}
