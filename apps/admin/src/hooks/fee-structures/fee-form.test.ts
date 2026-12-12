import { describe, expect, test } from "bun:test"

import { emptyFeeForm, feeEditFrom, losesDefault, nextDay, parseFeeEdit, parseFeeForm, parsePercent, parsePlanEdit, parsePlanForm, parseRateForm, planFormFrom, rateFormFrom, suggestedRateStart } from "./fee-form"
import type { FeeStructureRow, InstallmentOptionRow } from "./types"

const TODAY = "2027-03-01"
const fresh = { ...emptyFeeForm(TODAY, "c1"), name: "Monthly fee", rateAmount: "1500" }
const row = (o: Partial<FeeStructureRow> = {}): FeeStructureRow => ({
  id: "s1",
  name: "Monthly fee",
  branch: { id: "b", name: "Main" },
  course: { id: "c1", name: "Class", status: "active", subjectName: "Maths", grades: [] },
  intake: null,
  isDefault: true,
  billingType: "recurring",
  frequency: "monthly",
  accessDurationMonths: null,
  overdueGraceDays: 7,
  overdueAction: "notify",
  isActive: true,
  createdAt: "2027-01-01T00:00:00Z",
  rates: [],
  installmentOptions: [],
  activeEnrollments: 0,
  ...o,
})

describe("a new fee structure", () => {
  test("a recurring fee sends its frequency, no access months, blank overdue as null, and the first rate for all grades", () => {
    expect(parseFeeForm(fresh, TODAY)).toEqual({
      ok: true,
      input: {
        courseId: "c1", intakeId: null, name: "Monthly fee", billingType: "recurring", frequency: "monthly", accessDurationMonths: null, isDefault: false,
        overdueGraceDays: null, overdueAction: null, rate: { amount: "1500.00", gradeLevelId: null, effectiveFrom: TODAY }, installmentOptions: [],
      },
    })
  })
  test("a package has no frequency; blank access months mean lifetime; a plan is sent when offered", () => {
    const r = parseFeeForm({ ...fresh, billingType: "one_time_package", accessDurationMonths: " 6 ", offerInstallments: true, isDefault: true, overdueGraceDays: "10", overdueAction: "restrict", rateGradeId: "g1", intakeId: "i1" }, TODAY)
    expect(r.ok && r.input).toMatchObject({ frequency: null, accessDurationMonths: 6, isDefault: true, overdueGraceDays: 10, overdueAction: "restrict", intakeId: "i1" })
    expect(r.ok && r.input.rate.gradeLevelId).toBe("g1")
    expect(r.ok && r.input.installmentOptions).toEqual([{ name: "2 installments", installmentCount: 2, downPaymentPercent: "50.00", intervalDays: 30, surchargePercent: "0.00" }])
    const lifetime = parseFeeForm({ ...fresh, billingType: "one_time_package" }, TODAY)
    expect(lifetime.ok && lifetime.input.accessDurationMonths).toBe(null)
  })
  test("a recurring fee ignores a plan and access months left over from a package", () => {
    const r = parseFeeForm({ ...fresh, accessDurationMonths: "abc", offerInstallments: true, plan: { ...planFormFrom(), name: "" } }, TODAY)
    expect(r.ok && r.input.accessDurationMonths).toBe(null)
    expect(r.ok && r.input.installmentOptions).toEqual([])
  })
  test("the name is tidied and the amount accepts commas", () => {
    const r = parseFeeForm({ ...fresh, name: "  A   B ", rateAmount: "1,500.5" }, TODAY)
    expect(r.ok && [r.input.name, r.input.rate.amount]).toEqual(["A B", "1500.50"])
  })
  test("needs a course, a name and an amount above zero", () => {
    const r = parseFeeForm({ ...emptyFeeForm(TODAY), name: "", rateAmount: "" }, TODAY)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["courseId", "name", "rateAmount"])
  })
  test("refuses a bad amount, a past or unreal date, bad months and bad grace days", () => {
    const bad = (o: object) => parseFeeForm({ ...fresh, ...o }, TODAY).ok
    for (const rateAmount of ["0", "0.00", "-1", "1.234", "abc", "12345678901"]) expect(bad({ rateAmount })).toBe(false)
    expect(bad({ rateFrom: "2027-02-28" })).toBe(false)
    expect(bad({ rateFrom: "2027-02-30" })).toBe(false)
    expect(bad({ rateFrom: "" })).toBe(false)
    expect(bad({ rateFrom: TODAY })).toBe(true)
    for (const accessDurationMonths of ["0", "601", "1.5", "-2"]) expect(bad({ billingType: "one_time_package", accessDurationMonths })).toBe(false)
    expect(bad({ billingType: "one_time_package", accessDurationMonths: "600" })).toBe(true)
    for (const overdueGraceDays of ["-1", "366", "1.5", "x"]) expect(bad({ overdueGraceDays })).toBe(false)
    expect(bad({ overdueGraceDays: "0" })).toBe(true)
    expect(bad({ name: "x".repeat(121) })).toBe(false)
  })
  test("a package's plan is checked", () => {
    const withPlan = (plan: object) => parseFeeForm({ ...fresh, billingType: "one_time_package", offerInstallments: true, plan: { ...planFormFrom(), ...plan } }, TODAY)
    expect(withPlan({}).ok).toBe(true)
    for (const o of [{ name: " " }, { installmentCount: "1" }, { installmentCount: "61" }, { downPaymentPercent: "100" }, { intervalDays: "0" }, { surchargePercent: "-1" }]) expect(withPlan(o).ok).toBe(false)
    const r = withPlan({ installmentCount: "1" })
    if (!r.ok) expect(Object.keys(r.errors.plan ?? {})).toEqual(["installmentCount"])
  })
})

describe("percents and plans", () => {
  test("percents have at most two decimals and respect the limit", () => {
    expect(parsePercent("2.5", 100, false)).toBe("2.50")
    expect(parsePercent("99.99", 100, false)).toBe("99.99")
    expect(parsePercent("100", 100, false)).toBeUndefined()
    expect(parsePercent("100", 100, true)).toBe("100.00")
    expect(parsePercent("1.234", 100, false)).toBeUndefined()
    expect(parsePercent("-1", 100, false)).toBeUndefined()
    expect(parsePercent("", 100, false)).toBeUndefined()
  })
  test("editing a plan sends only what changed, comparing numbers rather than text", () => {
    const original: InstallmentOptionRow = { id: "p", name: "Two", installmentCount: 2, downPaymentPercent: "50.00", intervalDays: 30, surchargePercent: "2.50", isActive: true }
    const same = parsePlanEdit(planFormFrom(original), original)
    expect(same).toEqual({ ok: true, input: {} })
    const changed = parsePlanEdit({ ...planFormFrom(original), installmentCount: "3", surchargePercent: "5" }, original)
    expect(changed).toEqual({ ok: true, input: { installmentCount: 3, surchargePercent: "5.00" } })
    expect(parsePlanForm({ ...planFormFrom(original), installmentCount: "1" }).ok).toBe(false)
  })
})

describe("a new rate", () => {
  test("sends the amount, grade (null for all) and date", () => {
    expect(parseRateForm({ ...rateFormFrom("2027-05-01"), amount: "1,800" }, TODAY)).toEqual({ ok: true, input: { gradeLevelId: null, amount: "1800.00", effectiveFrom: "2027-05-01" } })
    const g = parseRateForm({ gradeLevelId: "g1", amount: "10", effectiveFrom: TODAY }, TODAY)
    expect(g.ok && g.input.gradeLevelId).toBe("g1")
  })
  test("refuses no amount, zero, a past date and an unreal date", () => {
    const bad = (o: object) => parseRateForm({ ...rateFormFrom(TODAY), amount: "10", ...o }, TODAY).ok
    expect(bad({ amount: "" })).toBe(false)
    expect(bad({ amount: "0" })).toBe(false)
    expect(bad({ effectiveFrom: "2027-02-28" })).toBe(false)
    expect(bad({ effectiveFrom: "2027-02-30" })).toBe(false)
    expect(bad({ effectiveFrom: "" })).toBe(false)
    expect(bad({})).toBe(true)
  })
})

describe("editing a structure", () => {
  test("nothing changed gives an empty edit", () => {
    expect(parseFeeEdit(feeEditFrom(row()), row())).toEqual({ ok: true, input: {} })
  })
  test("only changed fields are sent; the type is not sent when it did not change", () => {
    const f = { ...feeEditFrom(row()), name: " New  name ", overdueGraceDays: "", overdueAction: "restrict" as const, isDefault: false }
    expect(parseFeeEdit(f, row())).toEqual({ ok: true, input: { name: "New name", overdueGraceDays: null, overdueAction: "restrict", isDefault: false } })
  })
  test("changing the billing type sends the type with its frequency, and access months for a package", () => {
    const f = { ...feeEditFrom(row()), billingType: "one_time_package" as const, accessDurationMonths: "6" }
    expect(parseFeeEdit(f, row())).toEqual({ ok: true, input: { billingType: "one_time_package", frequency: null, accessDurationMonths: 6 } })
    const back = parseFeeEdit({ ...feeEditFrom(row({ billingType: "one_time_package", frequency: null, accessDurationMonths: 6 })), billingType: "recurring", frequency: "per_term" }, row({ billingType: "one_time_package", frequency: null, accessDurationMonths: 6 }))
    expect(back).toEqual({ ok: true, input: { billingType: "recurring", frequency: "per_term", accessDurationMonths: null } })
  })
  test("changing only the frequency counts as a type change", () => {
    expect(parseFeeEdit({ ...feeEditFrom(row()), frequency: "per_term" }, row())).toEqual({ ok: true, input: { billingType: "recurring", frequency: "per_term" } })
  })
  test("deactivating is sent with the default flag cleared; an inactive default is refused", () => {
    expect(parseFeeEdit({ ...feeEditFrom(row()), isActive: false, isDefault: false }, row())).toEqual({ ok: true, input: { isDefault: false, isActive: false } })
    expect(parseFeeEdit({ ...feeEditFrom(row()), isActive: false }, row()).ok).toBe(false)
  })
  test("blank name and bad numbers are refused", () => {
    expect(parseFeeEdit({ ...feeEditFrom(row()), name: " " }, row()).ok).toBe(false)
    expect(parseFeeEdit({ ...feeEditFrom(row()), overdueGraceDays: "-3" }, row()).ok).toBe(false)
    expect(parseFeeEdit({ ...feeEditFrom(row({ billingType: "one_time_package", frequency: null })), billingType: "one_time_package", accessDurationMonths: "0" }, row({ billingType: "one_time_package", frequency: null })).ok).toBe(false)
  })
})

const rate = (o: object) => ({ id: "r", gradeLevelId: null, gradeName: null, amount: "100.00", effectiveFrom: "2027-01-01", effectiveTo: null, ...o })

describe("the suggested start of a new rate", () => {
  test("the day after, by calendar: month end, year end and a leap day", () => {
    expect(nextDay("2027-01-31")).toBe("2027-02-01")
    expect(nextDay("2027-12-31")).toBe("2028-01-01")
    expect(nextDay("2028-02-28")).toBe("2028-02-29")
    expect(nextDay("2027-02-28")).toBe("2027-03-01")
  })
  test("today when the fee has no rate for that grade, or its rates started before today", () => {
    expect(suggestedRateStart([], "", "2027-05-01")).toBe("2027-05-01")
    expect(suggestedRateStart([rate({ effectiveFrom: "2027-04-30" })], "", "2027-05-01")).toBe("2027-05-01")
  })
  test("the day after a rate that starts today, because the server refuses a start on or before an existing start", () => {
    expect(suggestedRateStart([rate({ effectiveFrom: "2027-05-01" })], "", "2027-05-01")).toBe("2027-05-02")
  })
  test("the day after the latest scheduled rate, whatever the order of the rows", () => {
    const rates = [rate({ effectiveFrom: "2027-07-01" }), rate({ effectiveFrom: "2027-06-01" }), rate({ effectiveFrom: "2027-01-01" })]
    expect(suggestedRateStart(rates, "", "2027-05-01")).toBe("2027-07-02")
  })
  test("only the same grade counts: a grade rate does not move the all-grades date, and the reverse", () => {
    const rates = [rate({ gradeLevelId: "g1", effectiveFrom: "2027-09-01" }), rate({ effectiveFrom: "2027-05-01" })]
    expect(suggestedRateStart(rates, "", "2027-05-01")).toBe("2027-05-02")
    expect(suggestedRateStart(rates, "g1", "2027-05-01")).toBe("2027-09-02")
    expect(suggestedRateStart(rates, "g2", "2027-05-01")).toBe("2027-05-01")
  })
  test("the form starts on the suggested day, and that day passes the check", () => {
    const rates = [rate({ effectiveFrom: "2027-05-01" })]
    const f = { ...rateFormFrom("2027-05-01", rates), amount: "10" }
    expect(f.effectiveFrom).toBe("2027-05-02")
    expect(parseRateForm(f, "2027-05-01").ok).toBe(true)
  })
})

describe("deactivating the default", () => {
  const def = row({ isDefault: true, isActive: true })
  test("turning off Active on the default is flagged; an unchanged form, a non-default and an already inactive default are not", () => {
    expect(losesDefault({ ...feeEditFrom(def), isActive: false, isDefault: false }, def)).toBe(true)
    expect(losesDefault(feeEditFrom(def), def)).toBe(false)
    const other = row({ isDefault: false })
    expect(losesDefault({ ...feeEditFrom(other), isActive: false }, other)).toBe(false)
    const inactive = row({ isDefault: false, isActive: false })
    expect(losesDefault(feeEditFrom(inactive), inactive)).toBe(false)
  })
})
