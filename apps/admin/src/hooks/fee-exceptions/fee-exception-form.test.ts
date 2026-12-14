import { describe, expect, test } from "bun:test"


import type { FeeExceptionPickerEnrollment } from "./types"
import type { FeeStructureRow } from "@/hooks/fee-structures/types"
import {
  alternateOptions,
  defaultEndDay,
  eligibleEnrollments,
  emptyForm,
  enrollmentLabel,
  hasEndDay,
  REASON_MAX,
  REASON_MIN,
  noAlternateReason,
  toCreateInput,
  validateEndDay,
  validateForm,
  type FeeExceptionForm,
} from "./fee-exception-form"

const TODAY = "2027-03-10"

const enrol = (over: Partial<FeeExceptionPickerEnrollment> = {}): FeeExceptionPickerEnrollment =>
  ({
    id: "e1",
    student: { id: "s1", studentNo: "S-1", fullName: "Alice" },
    course: { id: "c1", name: "Maths", branch: { id: "b1", name: "Main" } },
    feeStructure: { id: "f1", name: "Monthly" },
    status: "active",
    ...over,
  }) as FeeExceptionPickerEnrollment

const fee = (id: string, over: Partial<FeeStructureRow> = {}): FeeStructureRow =>
  ({
    id,
    name: id,
    branch: { id: "b1", name: "Main" },
    course: { id: "c1", name: "Maths", status: "active", subjectName: "M", grades: [] },
    intake: null,
    isDefault: false,
    billingType: "recurring",
    frequency: "monthly",
    isActive: true,
    rates: [],
    installmentOptions: [],
    ...over,
  }) as FeeStructureRow

const good: FeeExceptionForm = {
  ...emptyForm(TODAY),
  studentId: "s1",
  enrollmentId: "e1",
  discountValue: "10",
  reason: " Sibling ",
}

describe("which enrolments and alternate options are offered", () => {
  test("only active enrolments", () => {
    const rows = [enrol({ id: "a" }), enrol({ id: "b", status: "dropped" }), enrol({ id: "c", status: "completed" })]
    expect(eligibleEnrollments(rows).map((r) => r.id)).toEqual(["a"])
    expect(eligibleEnrollments(undefined)).toEqual([])
  })
  test("the picker names the class, branch and fee option", () => {
    expect(enrollmentLabel(enrol())).toBe("Maths · Main · Monthly")
    expect(enrollmentLabel(enrol({ feeStructure: null }))).toBe("Maths · Main")
  })
  test("an alternate is another active, recurring option of the same class on the same cycle", () => {
    const structures = [
      fee("f1"),
      fee("f2"),
      fee("inactive", { isActive: false }),
      fee("other-class", { course: { id: "c2", name: "Sci", status: "active", subjectName: "S", grades: [] } }),
      fee("termly", { frequency: "per_term" }),
      fee("package", { billingType: "one_time_package", frequency: null }),
    ]
    expect(alternateOptions(structures, enrol()).map((s) => s.id)).toEqual(["f2"])
  })
  test("the enrolled option itself is never offered", () => {
    expect(alternateOptions([fee("f1")], enrol())).toEqual([])
  })
  test("nothing to replace: no fee option, an unknown one, or a package", () => {
    const structures = [fee("f1"), fee("f2")]
    expect(alternateOptions(structures, enrol({ feeStructure: null }))).toEqual([])
    expect(alternateOptions(structures, enrol({ feeStructure: { id: "gone", name: "x" } }))).toEqual([])
    expect(alternateOptions([fee("f1", { billingType: "one_time_package", frequency: null }), fee("f2")], enrol())).toEqual([])
    expect(alternateOptions(undefined, enrol())).toEqual([])
  })
  test("an empty list is explained", () => {
    expect(noAlternateReason([fee("f1"), fee("f2")], enrol())).toBeNull()
    expect(noAlternateReason([fee("f1")], enrol())).toContain("same cycle")
    expect(noAlternateReason([fee("f1")], enrol({ feeStructure: null }))).toContain("no fee option")
    expect(noAlternateReason([fee("f1", { billingType: "one_time_package", frequency: null })], enrol())).toContain("recurring")
    expect(noAlternateReason([], undefined)).toBeNull()
  })
})

describe("what the form checks before sending", () => {
  test("a good discount has no errors", () => {
    expect(validateForm(good)).toEqual({})
  })
  test("a student, then an enrolment, are required", () => {
    expect(validateForm({ ...good, studentId: "", enrollmentId: "" }).studentId).toBeDefined()
    const e = validateForm({ ...good, enrollmentId: "" })
    expect(e.enrollmentId).toBeDefined()
    expect(e.studentId).toBeUndefined()
  })
  test("a discount needs an amount above zero, and a percentage cannot pass 100", () => {
    expect(validateForm({ ...good, discountValue: "" }).discountValue).toBeDefined()
    expect(validateForm({ ...good, discountValue: "0" }).discountValue).toBeDefined()
    expect(validateForm({ ...good, discountValue: "abc" }).discountValue).toBeDefined()
    expect(validateForm({ ...good, discountValue: "100" }).discountValue).toBeUndefined()
    expect(validateForm({ ...good, discountValue: "100.01" }).discountValue).toContain("100")
    expect(validateForm({ ...good, discountType: "fixed", discountValue: "5000" }).discountValue).toBeUndefined()
  })
  test("an alternate needs the other fee option, and no discount amount", () => {
    const alt = { ...good, kind: "alternate_option" as const, discountValue: "" }
    expect(validateForm(alt).alternateFeeStructureId).toBeDefined()
    expect(validateForm(alt).discountValue).toBeUndefined()
    expect(validateForm({ ...alt, alternateFeeStructureId: "f2" })).toEqual({})
  })
  test("dates must be real, and the end after the start; an empty end is open-ended", () => {
    expect(validateForm({ ...good, effectiveFrom: "2027-02-30" }).effectiveFrom).toBeDefined()
    expect(validateForm({ ...good, effectiveTo: "" }).effectiveTo).toBeUndefined()
    expect(validateForm({ ...good, effectiveTo: "2027-13-01" }).effectiveTo).toBeDefined()
    expect(validateForm({ ...good, effectiveTo: TODAY }).effectiveTo).toContain("after")
    expect(validateForm({ ...good, effectiveTo: "2027-03-09" }).effectiveTo).toContain("after")
    expect(validateForm({ ...good, effectiveTo: "2027-03-11" }).effectiveTo).toBeUndefined()
  })
  test("a reason is required, and spaces alone are not one", () => {
    expect(validateForm({ ...good, reason: "   " }).reason).toBeDefined()
  })
  test("a reason is 3 to 500 characters after trimming, as the server reads it", () => {
    expect([REASON_MIN, REASON_MAX]).toEqual([3, 500])
    expect(validateForm({ ...good, reason: "" }).reason).toBe("A reason is required.")
    expect(validateForm({ ...good, reason: "ab" }).reason).toContain("at least 3")
    expect(validateForm({ ...good, reason: "  ab  " }).reason).toContain("at least 3")
    expect(validateForm({ ...good, reason: "abc" }).reason).toBeUndefined()
    expect(validateForm({ ...good, reason: `  ${"x".repeat(500)}  ` }).reason).toBeUndefined()
    expect(validateForm({ ...good, reason: "x".repeat(501) }).reason).toContain("500 characters or fewer")
  })
})

describe("the request", () => {
  test("a discount sends its type and the amount as the server reads it, not the alternate", () => {
    expect(toCreateInput({ ...good, discountValue: "12.5", alternateFeeStructureId: "stale" })).toEqual({
      enrollmentId: "e1",
      kind: "discount",
      discountType: "percent",
      discountValue: "12.50",
      effectiveFrom: TODAY,
      effectiveTo: null,
      reason: "Sibling",
    })
  })
  test("an alternate sends the other option and no discount fields, even if some were typed before switching kind", () => {
    const body = toCreateInput({ ...good, kind: "alternate_option", alternateFeeStructureId: "f2", discountValue: "10", effectiveTo: "2027-06-01" })
    expect(body).toEqual({
      enrollmentId: "e1",
      kind: "alternate_option",
      alternateFeeStructureId: "f2",
      effectiveFrom: TODAY,
      effectiveTo: "2027-06-01",
      reason: "Sibling",
    })
    expect("discountValue" in body).toBe(false)
  })
})

describe("ending an exception", () => {
  test("an exception that lasts a single day has no day to end on; an open-ended or longer one has", () => {
    expect(hasEndDay({ effectiveFrom: "2027-03-01", effectiveTo: null })).toBe(true)
    expect(hasEndDay({ effectiveFrom: "2027-03-01", effectiveTo: "2027-03-03" })).toBe(true)
    expect(hasEndDay({ effectiveFrom: "2027-03-01", effectiveTo: "2027-03-02" })).toBe(false)
    expect(hasEndDay({ effectiveFrom: "2027-02-28", effectiveTo: "2027-03-01" })).toBe(false)
    expect(hasEndDay({ effectiveFrom: "2027-02-28", effectiveTo: "2027-03-02" })).toBe(true)
  })
  test("it is offered today, or for one not started yet the day after it starts", () => {
    expect(defaultEndDay({ effectiveFrom: "2027-03-01" }, TODAY)).toBe("2027-03-10")
    expect(defaultEndDay({ effectiveFrom: TODAY }, TODAY)).toBe("2027-03-11")
    expect(defaultEndDay({ effectiveFrom: "2027-03-31" }, TODAY)).toBe("2027-04-01")
    expect(defaultEndDay({ effectiveFrom: "2027-02-28" }, "2027-02-28")).toBe("2027-03-01")
  })
  test("the end day must be real, after the start, and before an end the exception already has", () => {
    const open = { effectiveFrom: "2027-03-01", effectiveTo: null }
    expect(validateEndDay("2027-03-10", open)).toBeNull()
    expect(validateEndDay("2027-02-30", open)).toContain("real")
    expect(validateEndDay("2027-03-01", open)).toContain("after the start")
    expect(validateEndDay("2027-02-01", open)).toContain("after the start")
    const closing = { effectiveFrom: "2027-03-01", effectiveTo: "2027-04-01" }
    expect(validateEndDay("2027-03-31", closing)).toBeNull()
    expect(validateEndDay("2027-04-01", closing)).toContain("before the current end")
    expect(validateEndDay("2027-05-01", closing)).toContain("before the current end")
  })
})
