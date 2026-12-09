import type { ProgramInput } from "./types"
import type { DeliveryMode, LearningMode } from "@/lib/courses-data"

/** What the create-program form holds while it is being filled in: everything as the text the person typed or the option they chose. */
export type ProgramFormState = {
  name: string
  branchId: string
  subjectId: string
  learningMode: LearningMode
  deliveryMode: DeliveryMode
  capacity: string
  status: "draft" | "active"
  intakeName: string
  intakeStarts: string
  intakeEnds: string
  intakeCapacity: string
  feeName: string
  feeAmount: string
  feeMonths: string
  /** Empty for no teacher yet. */
  lecturerId: string
}

export type ProgramFormErrors = Partial<Record<keyof ProgramFormState, string>>

export const NAME_MAX = 120
export const CAPACITY_MAX = 100_000
export const ACCESS_MONTHS_MAX = 600

export function emptyProgramForm(branchId = ""): ProgramFormState {
  return {
    name: "",
    branchId,
    subjectId: "",
    learningMode: "scheduled",
    deliveryMode: "physical",
    capacity: "",
    status: "draft",
    intakeName: "",
    intakeStarts: "",
    intakeEnds: "",
    intakeCapacity: "",
    feeName: "",
    feeAmount: "",
    feeMonths: "",
    lecturerId: "",
  }
}

const tidy = (v: string) => v.trim().replace(/\s+/g, " ")

/** A real calendar day written YYYY-MM-DD (a date input gives this, a pasted text may not). */
export function isCalendarDay(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  return (
    t.getUTCFullYear() === y &&
    t.getUTCMonth() === mo - 1 &&
    t.getUTCDate() === d
  )
}

/** A whole number from 1 to `max`, or null when the text is blank (no limit). `undefined` means the text is not such a number. */
function wholeNumber(v: string, max: number): number | null | undefined {
  const t = v.trim()
  if (!t) return null
  if (!/^\d+$/.test(t)) return undefined
  const n = Number(t)
  return n >= 1 && n <= max ? n : undefined
}

/**
 * An amount as the decimal text the server stores ("45000.50"): digits with an optional point and at most two decimals, thousands commas and spaces
 * allowed, greater than zero, at most 9999999999.99 (what the money column holds). Anything else is undefined.
 */
export function parseAmount(v: string): string | undefined {
  // Grouping is checked before it is removed: "1,200" and "1 200.5" are amounts, "1,50" is a typo that must not become 150.
  if (!/^(\d+|\d{1,3}([,\s]\d{3})+)(\.\d{1,2})?$/.test(v.trim()))
    return undefined
  const t = v.trim().replace(/[,\s]/g, "")
  if (!/[1-9]/.test(t)) return undefined
  const [rawWhole = "", frac = ""] = t.split(".")
  // The limit applies to the number itself, so leading zeros ("0000000001.50") do not count against it.
  const whole = rawWhole.replace(/^0+(?=\d)/, "")
  if (whole.length > 10) return undefined
  return `${whole}.${frac.padEnd(2, "0")}`
}

/**
 * Turns the form into the request, or says what is wrong with each field. The server checks everything again (and knows what the form cannot: branch
 * access, whether the teacher teaches there); this is the first line, so a typo is caught before a round trip.
 */
export function parseProgramForm(
  f: ProgramFormState
):
  { ok: true; input: ProgramInput } | { ok: false; errors: ProgramFormErrors } {
  const errors: ProgramFormErrors = {}
  const name = tidy(f.name)
  if (!name) errors.name = "Program name is required."
  else if (name.length > NAME_MAX)
    errors.name = `Program name is at most ${NAME_MAX} characters.`
  if (!f.branchId) errors.branchId = "Choose a branch."
  if (!f.subjectId) errors.subjectId = "Choose a subject."

  const capacity = wholeNumber(f.capacity, CAPACITY_MAX)
  if (capacity === undefined)
    errors.capacity =
      "Capacity is a whole number of 1 or more, or leave it blank."

  let intake: ProgramInput["intake"]
  if (f.learningMode === "scheduled") {
    const intakeName = tidy(f.intakeName)
    if (!intakeName) errors.intakeName = "An intake needs a name."
    else if (intakeName.length > NAME_MAX)
      errors.intakeName = `Intake name is at most ${NAME_MAX} characters.`
    const starts = f.intakeStarts.trim()
    const ends = f.intakeEnds.trim()
    if (!starts) errors.intakeStarts = "Choose the intake's start date."
    else if (!isCalendarDay(starts))
      errors.intakeStarts = "Enter a real start date."
    if (ends && !isCalendarDay(ends))
      errors.intakeEnds = "Enter a real end date."
    else if (ends && isCalendarDay(starts) && ends < starts)
      errors.intakeEnds = "The end date cannot be before the start date."
    const intakeCapacity = wholeNumber(f.intakeCapacity, CAPACITY_MAX)
    if (intakeCapacity === undefined)
      errors.intakeCapacity =
        "Capacity is a whole number of 1 or more, or leave it blank."
    if (
      !errors.intakeName &&
      !errors.intakeStarts &&
      !errors.intakeEnds &&
      !errors.intakeCapacity
    ) {
      intake = {
        name: intakeName,
        startsOn: starts,
        endsOn: ends || null,
        capacity: intakeCapacity ?? null,
      }
    }
  }

  const feeName = tidy(f.feeName)
  if (feeName.length > NAME_MAX)
    errors.feeName = `Fee name is at most ${NAME_MAX} characters.`
  const amount = parseAmount(f.feeAmount)
  if (!f.feeAmount.trim()) errors.feeAmount = "Enter the package fee."
  else if (amount === undefined)
    errors.feeAmount =
      "The fee is an amount above zero with at most two decimals."
  const months = wholeNumber(f.feeMonths, ACCESS_MONTHS_MAX)
  if (months === undefined)
    errors.feeMonths = `Access is a whole number of months from 1 to ${ACCESS_MONTHS_MAX}, or leave it blank for lifetime access.`

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    input: {
      name,
      branchId: f.branchId,
      subjectId: f.subjectId,
      learningMode: f.learningMode,
      deliveryMode: f.deliveryMode,
      capacity: capacity ?? null,
      status: f.status,
      ...(intake ? { intake } : {}),
      fee: {
        ...(feeName ? { name: feeName } : {}),
        amount: amount!,
        accessDurationMonths: months ?? null,
      },
      lecturerId: f.lecturerId || null,
    },
  }
}
