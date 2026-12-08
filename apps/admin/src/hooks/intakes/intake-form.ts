import { isCalendarDay } from "@/hooks/courses/program-form"
import type { IntakeStatus } from "@/lib/courses-data"
import type { IntakeEdit, IntakeInput, IntakeRow } from "./types"

export const INTAKE_NAME_MAX = 120
export const INTAKE_CAPACITY_MAX = 100_000

/** What the intake form holds while it is being filled in. */
export type IntakeFormState = {
  courseId: string
  name: string
  startsOn: string
  /** Blank means open-ended. */
  endsOn: string
  /** Blank means no limit. */
  capacity: string
  status: IntakeStatus
}

export type IntakeFormErrors = Partial<Record<keyof IntakeFormState, string>>

export function intakeFormFrom(intake?: IntakeRow | null, courseId = ""): IntakeFormState {
  return {
    courseId: intake?.program.id ?? courseId,
    name: intake?.name ?? "",
    startsOn: intake?.startsOn ?? "",
    endsOn: intake?.endsOn ?? "",
    capacity: intake?.capacity == null ? "" : String(intake.capacity),
    status: intake?.status ?? "open",
  }
}

const tidy = (v: string) => v.trim().replace(/\s+/g, " ")

/**
 * Checks the whole form and returns what to send: everything for a new intake, only the changed fields when editing one (the program is fixed). A
 * cleared last day or capacity is sent as `null`. An edit that changes nothing gives an empty object, and the caller closes without a request.
 */
export function parseIntakeForm(
  form: IntakeFormState,
  original?: IntakeRow | null
): { ok: true; input: IntakeEdit | IntakeInput } | { ok: false; errors: IntakeFormErrors } {
  const errors: IntakeFormErrors = {}
  const name = tidy(form.name)
  if (!original && !form.courseId) errors.courseId = "Select the program this intake belongs to."
  if (!name) errors.name = "Intake name is required."
  else if (name.length > INTAKE_NAME_MAX) errors.name = `Intake name is at most ${INTAKE_NAME_MAX} characters.`
  if (!form.startsOn) errors.startsOn = "Start date is required."
  else if (!isCalendarDay(form.startsOn)) errors.startsOn = "Enter a real start date."
  const endsOn = form.endsOn.trim()
  if (endsOn && !isCalendarDay(endsOn)) errors.endsOn = "Enter a real end date."
  else if (endsOn && !errors.startsOn && endsOn < form.startsOn) errors.endsOn = "End date must be on or after the start date."
  const cap = form.capacity.trim()
  let capacity: number | null = null
  if (cap) {
    const n = /^\d+$/.test(cap) ? Number(cap) : NaN
    if (!(n >= 1 && n <= INTAKE_CAPACITY_MAX)) errors.capacity = `Capacity is a whole number from 1 to ${INTAKE_CAPACITY_MAX}, or blank for no limit.`
    else capacity = n
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  const nextEnd = endsOn || null
  if (!original) return { ok: true, input: { courseId: form.courseId, name, startsOn: form.startsOn, endsOn: nextEnd, capacity, status: form.status } }
  const input: IntakeEdit = {}
  if (name !== original.name) input.name = name
  if (form.startsOn !== original.startsOn) input.startsOn = form.startsOn
  if (nextEnd !== original.endsOn) input.endsOn = nextEnd
  if (capacity !== original.capacity) input.capacity = capacity
  if (form.status !== original.status) input.status = form.status
  return { ok: true, input }
}
