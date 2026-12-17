import { describe, expect, test } from "bun:test"

import {
  coursesOfLecturer,
  canShorten,
  defaultEndDay,
  emptyForm,
  formFromRule,
  nextRateStart,
  parseRate,
  toCreateInput,
  validateEndDay,
  validateForm,
} from "./commission-rule-form"
import type { CommissionRuleRow } from "./types"

const TODAY = "2027-03-10"
const filled = { ...emptyForm(TODAY), lecturerId: "L1", rate: "20" }
const rule = (over: Partial<CommissionRuleRow> = {}): CommissionRuleRow => ({
  id: "r1",
  lecturerId: "L1",
  lecturerName: "Ada",
  courseId: null,
  courseName: null,
  subjectId: null,
  subjectName: null,
  gradeLevelId: null,
  gradeLevelName: null,
  calcType: "percent",
  commissionRate: "20.00",
  effectiveFrom: "2027-01-01",
  effectiveTo: null,
  createdAt: "2027-01-01T00:00:00Z",
  status: "active",
  ...over,
})

describe("a new form", () => {
  test("is the lecturer's default as a percentage, starting on the organization's day", () => {
    expect(emptyForm(TODAY)).toEqual({
      lecturerId: "", scopeKind: "default", courseId: "", subjectId: "", gradeLevelId: "", calcType: "percent", rate: "", effectiveFrom: TODAY, effectiveTo: "",
    })
  })
})

describe("the rate", () => {
  test("a percentage is 0 to 100 with up to two decimals", () => {
    expect(["0", "0.5", "20", "100", "100.00", "12.25"].map((v) => parseRate(v, "percent"))).toEqual(["0.00", "0.50", "20.00", "100.00", "100.00", "12.25"])
    expect(["100.01", "101", "-1", "1.234", "", "abc", "1,50", "20%"].map((v) => parseRate(v, "percent"))).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined])
  })
  test("a fixed amount may be zero, groups of thousands, and is held to what the money column stores", () => {
    expect(["0", "500", "1,200", "1 200.5", " 750.00 "].map((v) => parseRate(v, "fixed_per_student_month"))).toEqual(["0.00", "500.00", "1200.00", "1200.50", "750.00"])
    expect(parseRate("9999999999.99", "fixed_per_student_month")).toBe("9999999999.99")
    expect(parseRate("10000000000", "fixed_per_student_month")).toBeUndefined()
    expect(parseRate("99999999999", "fixed_per_student_month")).toBeUndefined()
  })
  test("leading zeros do not count against the limit", () => {
    expect(parseRate("0000000001.5", "fixed_per_student_month")).toBe("1.50")
  })
})

describe("checking the form", () => {
  test("a default rule with a lecturer and a rate passes", () => {
    expect(validateForm(filled)).toEqual({})
  })
  test("asks for the lecturer and the rate", () => {
    expect(Object.keys(validateForm(emptyForm(TODAY))).sort()).toEqual(["lecturerId", "rate"])
  })
  test("a course rule needs its course, a subject rule its subject, a subject-and-grade rule both", () => {
    expect(validateForm({ ...filled, scopeKind: "course" }).courseId).toBeDefined()
    expect(validateForm({ ...filled, scopeKind: "course", courseId: "c" })).toEqual({})
    expect(validateForm({ ...filled, scopeKind: "subject" }).subjectId).toBeDefined()
    expect(validateForm({ ...filled, scopeKind: "subject", subjectId: "s" })).toEqual({})
    const sg = validateForm({ ...filled, scopeKind: "subject_grade" })
    expect([sg.subjectId !== undefined, sg.gradeLevelId !== undefined]).toEqual([true, true])
    expect(validateForm({ ...filled, scopeKind: "subject_grade", subjectId: "s" }).gradeLevelId).toBeDefined()
    expect(validateForm({ ...filled, scopeKind: "subject_grade", subjectId: "s", gradeLevelId: "g" })).toEqual({})
  })
  test("ids left over from another scope are not asked for", () => {
    expect(validateForm({ ...filled, scopeKind: "default", courseId: "", subjectId: "" })).toEqual({})
    expect(validateForm({ ...filled, scopeKind: "subject", subjectId: "s", gradeLevelId: "" })).toEqual({})
  })
  test("says what is wrong with a percentage and with a fixed amount", () => {
    expect(validateForm({ ...filled, rate: "150" }).rate).toContain("0 to 100")
    expect(validateForm({ ...filled, calcType: "fixed_per_student_month", rate: "-5" }).rate).toContain("0 or more")
    expect(validateForm({ ...filled, rate: "  " }).rate).toBe("Enter the rate.")
  })
  test("dates: a real start, and an end after it or empty", () => {
    expect(validateForm({ ...filled, effectiveFrom: "2027-02-31" }).effectiveFrom).toBeDefined()
    expect(validateForm({ ...filled, effectiveFrom: "" }).effectiveFrom).toBeDefined()
    expect(validateForm({ ...filled, effectiveTo: "2027-13-01" }).effectiveTo).toBeDefined()
    expect(validateForm({ ...filled, effectiveTo: TODAY }).effectiveTo).toBe("The end date must be after the start date.")
    expect(validateForm({ ...filled, effectiveTo: "2027-03-09" }).effectiveTo).toBeDefined()
    expect(validateForm({ ...filled, effectiveTo: "2027-03-11" })).toEqual({})
  })
})

describe("the request", () => {
  test("a default rule sends an empty scope and an open end as null", () => {
    expect(toCreateInput(filled)).toEqual({ lecturerId: "L1", scope: {}, calcType: "percent", rate: "20.00", effectiveFrom: TODAY, effectiveTo: null })
  })
  test("only the ids of the chosen scope are sent", () => {
    const leftovers = { ...filled, courseId: "c", subjectId: "s", gradeLevelId: "g" }
    expect(toCreateInput({ ...leftovers, scopeKind: "course" }).scope).toEqual({ courseId: "c" })
    expect(toCreateInput({ ...leftovers, scopeKind: "subject_grade" }).scope).toEqual({ subjectId: "s", gradeLevelId: "g" })
    expect(toCreateInput({ ...leftovers, scopeKind: "subject" }).scope).toEqual({ subjectId: "s" })
    expect(toCreateInput({ ...leftovers, scopeKind: "default" }).scope).toEqual({})
  })
  test("the rate goes as the decimal text and the end date as given", () => {
    const r = toCreateInput({ ...filled, calcType: "fixed_per_student_month", rate: "1,200", effectiveTo: "2027-06-01" })
    expect([r.calcType, r.rate, r.effectiveTo]).toEqual(["fixed_per_student_month", "1200.00", "2027-06-01"])
  })
})

describe("the classes a course rule can name", () => {
  const c = (id: string, name: string, status: string, lecturers: string[], branch = "Main") => ({
    id, name, status: status as never, branch: { id: "b", name: branch }, lecturers: lecturers.map((l) => ({ id: l, fullName: l, isPrimary: false, sharePercent: "100" })),
  })
  const all = [c("1", "Science G6", "active", ["L1"]), c("2", "Art", "active", ["L2"]), c("3", "Old", "archived", ["L1"]), c("4", "Maths", "draft", ["L1", "L2"], "East"), c("5", "Biology", "closed", ["L1"])]
  test("the ones the lecturer teaches that are not archived, by name", () => {
    expect(coursesOfLecturer(all, "L1")).toEqual([
      { value: "5", label: "Biology · Main" },
      { value: "4", label: "Maths · East" },
      { value: "1", label: "Science G6 · Main" },
    ])
  })
  test("nothing before a lecturer is chosen or the classes are loaded", () => {
    expect(coursesOfLecturer(all, "")).toEqual([])
    expect(coursesOfLecturer(undefined, "L1")).toEqual([])
    expect(coursesOfLecturer(all, "nobody")).toEqual([])
  })
})

describe("adding a new rate for a rule's scope", () => {
  test("starts the day the rule ends when that is ahead, otherwise today", () => {
    expect(nextRateStart({ effectiveTo: "2027-06-01" }, TODAY)).toBe("2027-06-01")
    expect(nextRateStart({ effectiveTo: TODAY }, TODAY)).toBe(TODAY)
    expect(nextRateStart({ effectiveTo: "2027-01-01" }, TODAY)).toBe(TODAY)
    expect(nextRateStart({ effectiveTo: null }, TODAY)).toBe(TODAY)
  })
  test("keeps the lecturer, scope and calculation, and asks for a new rate", () => {
    const f = formFromRule(rule({ courseId: "c1", calcType: "fixed_per_student_month", effectiveTo: "2027-06-01" }), "course", TODAY)
    expect(f).toEqual({ lecturerId: "L1", scopeKind: "course", courseId: "c1", subjectId: "", gradeLevelId: "", calcType: "fixed_per_student_month", rate: "", effectiveFrom: "2027-06-01", effectiveTo: "" })
    const g = formFromRule(rule({ subjectId: "s", gradeLevelId: "g" }), "subject_grade", TODAY)
    expect([g.scopeKind, g.subjectId, g.gradeLevelId]).toEqual(["subject_grade", "s", "g"])
  })
})

describe("ending a rule", () => {
  test("offers today, or the day after a rule that has not started begins", () => {
    expect(defaultEndDay({ effectiveFrom: "2027-01-01" }, TODAY)).toBe(TODAY)
    expect(defaultEndDay({ effectiveFrom: TODAY }, TODAY)).toBe("2027-03-11")
    expect(defaultEndDay({ effectiveFrom: "2027-03-20" }, TODAY)).toBe("2027-03-21")
    expect(defaultEndDay({ effectiveFrom: "2027-12-31" }, "2027-12-30")).toBe("2028-01-01")
  })
  test("the end day must be real, after the start, and before the current end", () => {
    const open = { effectiveFrom: "2027-01-01", effectiveTo: null }
    expect(validateEndDay("2027-02-30", open)).toBe("Enter a real date.")
    expect(validateEndDay("", open)).toBe("Enter a real date.")
    expect(validateEndDay("2027-01-01", open)).toBe("The end date must be after the start date.")
    expect(validateEndDay("2027-01-02", open)).toBeNull()
    const closed = { effectiveFrom: "2027-01-01", effectiveTo: "2027-06-01" }
    expect(validateEndDay("2027-06-01", closed)).toBe("Choose a day before the current end date.")
    expect(validateEndDay("2027-07-01", closed)).toBe("Choose a day before the current end date.")
    expect(validateEndDay("2027-05-31", closed)).toBeNull()
  })
  test("a rule can be shortened only while a day fits between its start and its end", () => {
    expect(canShorten({ effectiveFrom: "2027-01-01", effectiveTo: null })).toBe(true)
    expect(canShorten({ effectiveFrom: "2027-01-01", effectiveTo: "2027-01-03" })).toBe(true) // 01-02 still fits
    expect(canShorten({ effectiveFrom: "2027-01-01", effectiveTo: "2027-01-02" })).toBe(false) // already one day
    expect(canShorten({ effectiveFrom: "2027-12-31", effectiveTo: "2028-01-01" })).toBe(false) // across a year end
    expect(canShorten({ effectiveFrom: "2027-12-31", effectiveTo: "2028-01-02" })).toBe(true)
    // It agrees with validateEndDay: a day exists exactly when one passes.
    for (const r of [
      { effectiveFrom: "2027-01-01", effectiveTo: "2027-01-02" },
      { effectiveFrom: "2027-01-01", effectiveTo: "2027-01-03" },
    ])
      expect(canShorten(r)).toBe(validateEndDay("2027-01-02", r) === null)
  })
})
