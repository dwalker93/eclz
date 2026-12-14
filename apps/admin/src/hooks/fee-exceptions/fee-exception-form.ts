/**
 * The add and end forms of fee exceptions, as plain functions so they are tested without a browser: which enrolments and alternate fee options can be
 * offered, what to check before saving, and the request. The server checks all of this again and stays the authority; this only says it sooner and in the
 * field it belongs to.
 */
import { isCalendarDay, parseAmount } from "@/hooks/courses/program-form"
import type { FeeStructureRow } from "@/hooks/fee-structures/types"
import { nextDay } from "@/hooks/fee-structures/fee-form"
import type {
  CreateFeeExceptionInput,
  DiscountType,
  FeeExceptionKind,
  FeeExceptionPickerEnrollment,
  FeeExceptionRow,
} from "./types"

export type FeeExceptionForm = {
  studentId: string
  enrollmentId: string
  kind: FeeExceptionKind
  alternateFeeStructureId: string
  discountType: DiscountType
  discountValue: string
  effectiveFrom: string
  effectiveTo: string
  reason: string
}

export type FeeExceptionFormErrors = Partial<
  Record<
    | "studentId"
    | "enrollmentId"
    | "alternateFeeStructureId"
    | "discountValue"
    | "effectiveFrom"
    | "effectiveTo"
    | "reason",
    string
  >
>

/** A new form: a discount starting on the organization's day. */
export const emptyForm = (today: string): FeeExceptionForm => ({
  studentId: "",
  enrollmentId: "",
  kind: "discount",
  alternateFeeStructureId: "",
  discountType: "percent",
  discountValue: "",
  effectiveFrom: today,
  effectiveTo: "",
  reason: "",
})

/** The enrolments an exception can attach to: active ones. (The server refuses any other.) Active ones come first from the server already. */
export const eligibleEnrollments = (rows: FeeExceptionPickerEnrollment[] | undefined): FeeExceptionPickerEnrollment[] =>
  (rows ?? []).filter((r) => r.status === "active")

/** "Maths · Main · Maths monthly": what an enrolment is called in the picker. */
export const enrollmentLabel = (e: FeeExceptionPickerEnrollment) =>
  [e.course.name, e.course.branch.name, e.feeStructure?.name].filter(Boolean).join(" · ")

/**
 * The fee options an alternate can be (D20): another active, recurring option of the same class that bills on the same cycle as the one the student is enrolled
 * on. Empty when the enrolment's own option is not known to be recurring, since there is then nothing to replace.
 */
export function alternateOptions(
  structures: FeeStructureRow[] | undefined,
  enrollment: Pick<FeeExceptionPickerEnrollment, "course" | "feeStructure"> | undefined
): FeeStructureRow[] {
  if (!structures || !enrollment?.feeStructure) return []
  const base = structures.find((s) => s.id === enrollment.feeStructure?.id)
  if (!base || base.billingType !== "recurring") return []
  return structures.filter(
    (s) =>
      s.id !== base.id &&
      s.course.id === enrollment.course.id &&
      s.isActive &&
      s.billingType === "recurring" &&
      s.frequency === base.frequency
  )
}

/** Why an alternate cannot be offered for this enrolment, or null when at least one can. Said in the form so an empty list is not a mystery. */
export function noAlternateReason(
  structures: FeeStructureRow[] | undefined,
  enrollment: Pick<FeeExceptionPickerEnrollment, "course" | "feeStructure"> | undefined
): string | null {
  if (!enrollment) return null
  if (!enrollment.feeStructure) return "This enrolment has no fee option for an alternate to replace."
  const base = structures?.find((s) => s.id === enrollment.feeStructure?.id)
  if (base && base.billingType !== "recurring") return "An alternate only replaces a recurring fee option."
  if (alternateOptions(structures, enrollment).length === 0)
    return "No other active recurring fee option of this class bills on the same cycle."
  return null
}

/** The length the server accepts for a reason, counted after trimming. */
export const REASON_MIN = 3
export const REASON_MAX = 500

/** What is wrong with the form, field by field; empty when it can be sent. */
export function validateForm(f: FeeExceptionForm): FeeExceptionFormErrors {
  const errors: FeeExceptionFormErrors = {}
  if (!f.studentId) errors.studentId = "Choose the student."
  else if (!f.enrollmentId) errors.enrollmentId = "Choose the enrolment this exception attaches to."
  if (f.kind === "alternate_option") {
    if (!f.alternateFeeStructureId) errors.alternateFeeStructureId = "Choose the alternate fee option."
  } else {
    const amount = parseAmount(f.discountValue)
    if (f.discountValue.trim() === "") errors.discountValue = "Enter the discount."
    else if (amount === undefined) errors.discountValue = "Enter an amount above zero, with up to two decimals."
    else if (f.discountType === "percent" && Number(amount) > 100) errors.discountValue = "A percentage cannot be above 100."
  }
  if (!isCalendarDay(f.effectiveFrom)) errors.effectiveFrom = "Enter a real start date."
  if (f.effectiveTo !== "") {
    if (!isCalendarDay(f.effectiveTo)) errors.effectiveTo = "Enter a real end date, or leave it empty."
    else if (isCalendarDay(f.effectiveFrom) && f.effectiveTo <= f.effectiveFrom)
      errors.effectiveTo = "The end date must be after the start date."
  }
  const reason = f.reason.trim().length
  if (reason === 0) errors.reason = "A reason is required."
  else if (reason < REASON_MIN) errors.reason = `Give a reason of at least ${REASON_MIN} characters.`
  else if (reason > REASON_MAX) errors.reason = `Keep the reason to ${REASON_MAX} characters or fewer (it is ${reason}).`
  return errors
}

/** The request for a form that passed `validateForm`: only the fields of its kind are sent, since the server refuses the other kind's. */
export function toCreateInput(f: FeeExceptionForm): CreateFeeExceptionInput {
  const common = {
    enrollmentId: f.enrollmentId,
    effectiveFrom: f.effectiveFrom,
    effectiveTo: f.effectiveTo === "" ? null : f.effectiveTo,
    reason: f.reason.trim(),
  }
  if (f.kind === "alternate_option")
    return { ...common, kind: "alternate_option", alternateFeeStructureId: f.alternateFeeStructureId }
  return {
    ...common,
    kind: "discount",
    discountType: f.discountType,
    discountValue: parseAmount(f.discountValue) ?? f.discountValue,
  }
}

/**
 * The day an exception is offered to end on: today, or, for one that has not started, the day after it starts (the server wants an end after the start, so a
 * scheduled exception cannot end today).
 */
export const defaultEndDay = (e: Pick<FeeExceptionRow, "effectiveFrom">, today: string) =>
  today <= e.effectiveFrom ? nextDay(e.effectiveFrom) : today

/**
 * Whether any day is a valid end for this exception: after its start and before its current end. An open-ended exception always has one; one that lasts
 * a single day (it ends the day after it starts) has none, and the server would refuse every choice.
 */
export const hasEndDay = (e: Pick<FeeExceptionRow, "effectiveFrom" | "effectiveTo">) =>
  e.effectiveTo === null || nextDay(e.effectiveFrom) < e.effectiveTo

/** What is wrong with an end day for this exception, or null. */
export function validateEndDay(
  day: string,
  e: Pick<FeeExceptionRow, "effectiveFrom" | "effectiveTo">
): string | null {
  if (!isCalendarDay(day)) return "Enter a real date."
  if (day <= e.effectiveFrom) return "The end date must be after the start date."
  if (e.effectiveTo !== null && day >= e.effectiveTo) return "Choose a day before the current end date."
  return null
}
