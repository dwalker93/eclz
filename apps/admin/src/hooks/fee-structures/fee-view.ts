import type { FeeBillingType, FeeFrequency } from "@/lib/courses-data"
import type { FeeRateRow, FeeStructureRow, OverdueAction } from "./types"

export type FeeStructureStatus = "active" | "inactive" | "scheduled"

/** Today in the organization's usual zone (Sri Lanka) as YYYY-MM-DD. The server decides what "today" is for every rule; this only labels the screen. */
export function todayColombo(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Colombo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
}

/** True when the rate applies on `day` (the end day is exclusive). */
export function rateAppliesOn(rate: FeeRateRow, day: string): boolean {
  return (
    rate.effectiveFrom <= day &&
    (rate.effectiveTo === null || day < rate.effectiveTo)
  )
}

/**
 * The rate an enrolment would be billed on `day`, from the rates in force that day only (never an upcoming or an expired one). `exact` is true when
 * one rate for all grades applies, so the amount does not depend on the student's grade; otherwise the amount is a reference (the lowest in force)
 * and the invoice uses the rate of the student's own grade.
 */
export function rateInForce(
  structure: FeeStructureRow,
  day: string
): { amount: string; exact: boolean } | null {
  const applying = structure.rates.filter((r) => rateAppliesOn(r, day))
  if (applying.length === 0) return null
  const allGrades = applying.find((r) => r.gradeLevelId === null)
  if (allGrades)
    return { amount: allGrades.amount, exact: applying.length === 1 }
  const lowest = [...applying].sort(
    (a, b) => Number(a.amount) - Number(b.amount)
  )[0]!
  return { amount: lowest.amount, exact: false }
}

/**
 * The rate to show for a structure on `day`: the one for all grades that applies, else the first rate that applies, else the next one to start, else
 * the latest one that ended. Null when there are no rates.
 */
export function currentRate(
  structure: FeeStructureRow,
  day: string
): FeeRateRow | null {
  const applying = structure.rates.filter((r) => rateAppliesOn(r, day))
  const pick = applying.find((r) => r.gradeLevelId === null) ?? applying[0]
  if (pick) return pick
  const upcoming = structure.rates
    .filter((r) => r.effectiveFrom > day)
    .sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0]
  if (upcoming) return upcoming
  return (
    [...structure.rates].sort((a, b) =>
      b.effectiveFrom.localeCompare(a.effectiveFrom)
    )[0] ?? null
  )
}

/** Inactive, scheduled (no rate applies yet but one will start) or active. */
export function structureStatus(
  structure: FeeStructureRow,
  day: string
): FeeStructureStatus {
  if (!structure.isActive) return "inactive"
  const anyApplies = structure.rates.some((r) => rateAppliesOn(r, day))
  const anyLater = structure.rates.some((r) => r.effectiveFrom > day)
  return !anyApplies && anyLater ? "scheduled" : "active"
}

export const statusLabels: Record<FeeStructureStatus, string> = {
  active: "Active",
  inactive: "Inactive",
  scheduled: "Scheduled (future)",
}

/** "1,500.00" style text for a decimal string such as "1500.00". */
export function formatAmount(amount: string): string {
  const [whole = "0", frac = "00"] = amount.split(".")
  return `${new Intl.NumberFormat("en-GB").format(Number(whole))}.${frac.padEnd(2, "0")}`
}

export const billingTypeLabels: Record<FeeBillingType, string> = {
  recurring: "Recurring",
  one_time_package: "One-time package",
}
export const frequencyLabels: Record<FeeFrequency, string> = {
  monthly: "Monthly",
  per_term: "Per term",
}
export const overdueActionLabels: Record<OverdueAction, string> = {
  none: "No automatic action",
  notify: "Notify guardians",
  restrict: "Restrict access",
  notify_and_restrict: "Notify and restrict",
}
/** What the person sees when the fee leaves overdue handling to the organization's settings. */
export const overdueFollowsOrganization = "Follows the organization"
export const billingTypeOptions = (
  Object.keys(billingTypeLabels) as FeeBillingType[]
).map((value) => ({ value, label: billingTypeLabels[value] }))
export const frequencyOptions = (
  Object.keys(frequencyLabels) as FeeFrequency[]
).map((value) => ({ value, label: frequencyLabels[value] }))
export const overdueActionOptions = [
  { value: "", label: overdueFollowsOrganization },
  ...(Object.keys(overdueActionLabels) as OverdueAction[]).map((value) => ({
    value,
    label: overdueActionLabels[value],
  })),
]
