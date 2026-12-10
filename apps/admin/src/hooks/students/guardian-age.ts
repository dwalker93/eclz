/**
 * The guardian rule (B2) as the register form can explain it: a student whose age on the registration day is below the organization's
 * `guardianRequiredBelowAge` needs a parent with name, phone and address. This only informs the person filling the form; the server decides,
 * so nothing here blocks a submit.
 */

export type GuardianNeed =
  | { kind: "unknown" }
  | { kind: "required"; age: number }
  | { kind: "optional"; age: number }

/** A real calendar day written YYYY-MM-DD (so `2027-02-31` and `2027-13-01` are not). */
function parseDay(value: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const y = Number(match[1])
  const m = Number(match[2])
  const d = Number(match[3])
  const real = new Date(Date.UTC(y, m - 1, d))
  if (
    real.getUTCFullYear() !== y ||
    real.getUTCMonth() !== m - 1 ||
    real.getUTCDate() !== d
  )
    return null
  return { y, m, d }
}

/**
 * Whole years between a date of birth and a day. A birthday counts on its day, and a 29 February birthday counts from 1 March in a year with no
 * 29 February, the same as the server. Null when either date is not a real day or the birth date is after the day.
 */
export function ageOn(dateOfBirth: string, day: string): number | null {
  const b = parseDay(dateOfBirth)
  const t = parseDay(day)
  if (!b || !t) return null
  let age = t.y - b.y
  if (t.m < b.m || (t.m === b.m && t.d < b.d)) age--
  return age < 0 ? null : age
}

/** Whether the guardian rule applies to a student born on `dateOfBirth`, on `day`, with the organization's limit. */
export function guardianNeed(
  dateOfBirth: string,
  day: string,
  limit: number
): GuardianNeed {
  const age = ageOn(dateOfBirth, day)
  if (age === null) return { kind: "unknown" }
  return age < limit ? { kind: "required", age } : { kind: "optional", age }
}

/** The line under the date of birth. Empty until the date is a real one. */
export function guardianAdvice(need: GuardianNeed, limit: number): string {
  if (need.kind === "unknown")
    return `A student below age ${limit} needs a parent with name, phone and address.`
  if (need.kind === "required") {
    return `Age ${need.age} today, below ${limit}: a parent with name, phone and address is required.`
  }
  return `Age ${need.age} today: parent details are optional (required below age ${limit}).`
}
