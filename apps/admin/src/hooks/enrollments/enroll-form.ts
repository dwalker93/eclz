import type { EnrollInput } from "./types"

const DUE_MAX = 365
const REASON_MAX = 500

export type EnrollFormState = {
  courseId: string
  intakeId: string
  /** Blank means the course's default option. */
  feeStructureId: string
  installmentOptionId: string
  preferredMode: "" | "physical" | "online"
  dueAfterDays: string
  /** On after the server said the grade is not one the course serves. */
  override: boolean
  overrideReason: string
}
export type EnrollFormErrors = Partial<Record<keyof EnrollFormState, string>>

export const emptyEnrollForm: EnrollFormState = {
  courseId: "",
  intakeId: "",
  feeStructureId: "",
  installmentOptionId: "",
  preferredMode: "",
  dueAfterDays: "",
  override: false,
  overrideReason: "",
}

/** What the form needs to know about the chosen course and fee option; the server checks every rule again. */
export type EnrollContext = {
  studentId: string
  needsIntake: boolean
  /** The course has fee options but no default to fall back on, so one must be chosen. */
  feeNeedsChoice: boolean
  /** The fee option that will apply (chosen or automatic) is a one-time package. */
  isPackage: boolean
}

export function parseEnrollForm(
  f: EnrollFormState,
  ctx: EnrollContext
): { ok: true; input: EnrollInput } | { ok: false; errors: EnrollFormErrors } {
  const errors: EnrollFormErrors = {}
  if (!f.courseId) errors.courseId = "Choose the class or program."
  if (f.courseId && ctx.needsIntake && !f.intakeId)
    errors.intakeId = "Choose the intake."
  if (f.courseId && ctx.feeNeedsChoice && !f.feeStructureId)
    errors.feeStructureId = "Choose the fee option: this course has no default."
  const packageNoPlan = ctx.isPackage && !f.installmentOptionId
  let due: number | undefined
  if (packageNoPlan && f.dueAfterDays.trim() !== "") {
    const n = Number(f.dueAfterDays)
    if (
      !/^\d+$/.test(f.dueAfterDays.trim()) ||
      !Number.isInteger(n) ||
      n < 0 ||
      n > DUE_MAX
    )
      errors.dueAfterDays = `Enter whole days from 0 to ${DUE_MAX}.`
    else due = n
  }
  const reason = f.overrideReason.trim().replace(/\s+/g, " ")
  if (f.override) {
    if (!reason)
      errors.overrideReason =
        "Give the reason for enrolling outside the course's grades."
    else if (reason.length > REASON_MAX)
      errors.overrideReason = `The reason is at most ${REASON_MAX} characters.`
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    input: {
      studentId: ctx.studentId,
      courseId: f.courseId,
      ...(ctx.needsIntake ? { intakeId: f.intakeId } : {}),
      ...(f.feeStructureId ? { feeStructureId: f.feeStructureId } : {}),
      ...(ctx.isPackage && f.installmentOptionId
        ? { installmentOptionId: f.installmentOptionId }
        : {}),
      ...(f.preferredMode ? { preferredMode: f.preferredMode } : {}),
      ...(due !== undefined ? { dueAfterDays: due } : {}),
      ...(f.override ? { gradeOverride: { reason } } : {}),
    },
  }
}

export type DropFormErrors = { reason?: string }

/** The reason for dropping is required (it is audited) and at most 500 characters. */
export function parseDropReason(
  raw: string
): { ok: true; reason: string } | { ok: false; errors: DropFormErrors } {
  const reason = raw.trim().replace(/\s+/g, " ")
  if (!reason)
    return { ok: false, errors: { reason: "Give the reason for dropping." } }
  if (reason.length > REASON_MAX)
    return {
      ok: false,
      errors: { reason: `The reason is at most ${REASON_MAX} characters.` },
    }
  return { ok: true, reason }
}
