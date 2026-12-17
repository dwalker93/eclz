/**
 * The add and end forms of commission rules, as plain functions so they are tested without a browser: which classes a lecturer's course rule can name, what to
 * check before saving, the request, and the end day. The server checks all of this again and stays the authority; this only says it sooner and in the field it
 * belongs to.
 */
import { isCalendarDay } from "@/hooks/courses/program-form"
import type { CourseRow } from "@/hooks/courses/types"
import { nextDay } from "@/hooks/fee-structures/fee-form"
import type {
  CommissionCalcType,
  CommissionRuleRow,
  CommissionScopeKind,
  CreateCommissionRuleInput,
} from "./types"

export type CommissionRuleForm = {
  lecturerId: string
  scopeKind: CommissionScopeKind
  courseId: string
  subjectId: string
  gradeLevelId: string
  calcType: CommissionCalcType
  rate: string
  effectiveFrom: string
  effectiveTo: string
}

export type CommissionRuleFormErrors = Partial<
  Record<"lecturerId" | "courseId" | "subjectId" | "gradeLevelId" | "rate" | "effectiveFrom" | "effectiveTo", string>
>

/** A new form: the lecturer's default as a percentage, starting on the organization's day. */
export const emptyForm = (today: string): CommissionRuleForm => ({
  lecturerId: "",
  scopeKind: "default",
  courseId: "",
  subjectId: "",
  gradeLevelId: "",
  calcType: "percent",
  rate: "",
  effectiveFrom: today,
  effectiveTo: "",
})

/**
 * The first day a new rate for the same lecturer and scope can start: the day the rule ends, or today when it is open-ended, ended already or ends before
 * today. For an open-ended rule the person ends it first; the server says so if the dates overlap.
 */
export const nextRateStart = (r: Pick<CommissionRuleRow, "effectiveTo">, today: string) =>
  r.effectiveTo !== null && r.effectiveTo > today ? r.effectiveTo : today

/** A form for "add a new rate for this scope": the rule's lecturer, scope and calculation, with no rate yet. */
export const formFromRule = (r: CommissionRuleRow, scopeKind: CommissionScopeKind, today: string): CommissionRuleForm => ({
  lecturerId: r.lecturerId,
  scopeKind,
  courseId: r.courseId ?? "",
  subjectId: r.subjectId ?? "",
  gradeLevelId: r.gradeLevelId ?? "",
  calcType: r.calcType,
  rate: "",
  effectiveFrom: nextRateStart(r, today),
  effectiveTo: "",
})

/** The classes a course rule for this lecturer can name: the ones they teach that are not archived, by name. Nothing until a lecturer is chosen. */
export function coursesOfLecturer(
  courses: Pick<CourseRow, "id" | "name" | "status" | "branch" | "lecturers">[] | undefined,
  lecturerId: string
): { value: string; label: string }[] {
  if (!courses || !lecturerId) return []
  return courses
    .filter((c) => c.status !== "archived" && c.lecturers.some((l) => l.id === lecturerId))
    .map((c) => ({ value: c.id, label: `${c.name} · ${c.branch.name}` }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

/**
 * A rate as the decimal text the server stores: digits with an optional point and at most two decimals (grouping commas and spaces allowed, "1,50" is a typo
 * and refused). Zero is allowed, since the institute may keep nothing from a lecturer. A percentage is 0 to 100; a fixed amount has at most ten digits before
 * the point (what the money column holds, 9999999999.99). Anything else is undefined.
 */
export function parseRate(v: string, calcType: CommissionCalcType): string | undefined {
  if (!/^(\d+|\d{1,3}([,\s]\d{3})+)(\.\d{1,2})?$/.test(v.trim())) return undefined
  const t = v.trim().replace(/[,\s]/g, "")
  const [rawWhole = "", frac = ""] = t.split(".")
  const whole = rawWhole.replace(/^0+(?=\d)/, "")
  if (whole.length > 10) return undefined
  const n = Number(`${whole}.${frac.padEnd(2, "0")}`)
  if (calcType === "percent" && n > 100) return undefined
  return `${whole}.${frac.padEnd(2, "0")}`
}

/** What is wrong with the form, field by field; empty when it can be sent. */
export function validateForm(f: CommissionRuleForm): CommissionRuleFormErrors {
  const errors: CommissionRuleFormErrors = {}
  if (!f.lecturerId) errors.lecturerId = "Choose the lecturer."
  if (f.scopeKind === "course" && !f.courseId) errors.courseId = "Choose the course."
  if ((f.scopeKind === "subject" || f.scopeKind === "subject_grade") && !f.subjectId) errors.subjectId = "Choose the subject."
  if (f.scopeKind === "subject_grade" && !f.gradeLevelId) errors.gradeLevelId = "Choose the grade."
  if (f.rate.trim() === "") errors.rate = "Enter the rate."
  else if (parseRate(f.rate, f.calcType) === undefined)
    errors.rate =
      f.calcType === "percent"
        ? "Enter a percentage from 0 to 100, with up to two decimals."
        : "Enter an amount of 0 or more, with up to two decimals."
  if (!isCalendarDay(f.effectiveFrom)) errors.effectiveFrom = "Enter a real start date."
  if (f.effectiveTo !== "") {
    if (!isCalendarDay(f.effectiveTo)) errors.effectiveTo = "Enter a real end date, or leave it empty."
    else if (isCalendarDay(f.effectiveFrom) && f.effectiveTo <= f.effectiveFrom)
      errors.effectiveTo = "The end date must be after the start date."
  }
  return errors
}

/** The request for a form that passed `validateForm`: only the ids of its scope are sent, since the server refuses a scope that names more. */
export function toCreateInput(f: CommissionRuleForm): CreateCommissionRuleInput {
  const scope: CreateCommissionRuleInput["scope"] =
    f.scopeKind === "course"
      ? { courseId: f.courseId }
      : f.scopeKind === "subject_grade"
        ? { subjectId: f.subjectId, gradeLevelId: f.gradeLevelId }
        : f.scopeKind === "subject"
          ? { subjectId: f.subjectId }
          : {}
  return {
    lecturerId: f.lecturerId,
    scope,
    calcType: f.calcType,
    rate: parseRate(f.rate, f.calcType) ?? f.rate,
    effectiveFrom: f.effectiveFrom,
    effectiveTo: f.effectiveTo === "" ? null : f.effectiveTo,
  }
}

/**
 * The day a rule is offered to end on: today, or, for one that has not started, the day after it starts (the server wants an end after the start, so a
 * scheduled rule cannot end today).
 */
export const defaultEndDay = (r: Pick<CommissionRuleRow, "effectiveFrom">, today: string) =>
  today <= r.effectiveFrom ? nextDay(r.effectiveFrom) : today

/** Whether any day can still end this rule: it must fall after the start and before the current end, so a rule that already ends the day after it starts cannot be shortened. */
export const canShorten = (r: Pick<CommissionRuleRow, "effectiveFrom" | "effectiveTo">) =>
  r.effectiveTo === null || nextDay(r.effectiveFrom) < r.effectiveTo

/** What is wrong with an end day for this rule, or null. A rule can only be shortened, never extended. */
export function validateEndDay(day: string, r: Pick<CommissionRuleRow, "effectiveFrom" | "effectiveTo">): string | null {
  if (!isCalendarDay(day)) return "Enter a real date."
  if (day <= r.effectiveFrom) return "The end date must be after the start date."
  if (r.effectiveTo !== null && day >= r.effectiveTo) return "Choose a day before the current end date."
  return null
}
