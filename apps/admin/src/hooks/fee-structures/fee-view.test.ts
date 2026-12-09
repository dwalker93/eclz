import { describe, expect, test } from "bun:test"

import {
  currentRate,
  formatAmount,
  rateAppliesOn,
  rateInForce,
  structureStatus,
  todayColombo,
} from "./fee-view"
import type { FeeRateRow, FeeStructureRow } from "./types"

const rate = (o: Partial<FeeRateRow>): FeeRateRow => ({
  id: "r",
  gradeLevelId: null,
  gradeName: null,
  amount: "1000.00",
  effectiveFrom: "2027-01-01",
  effectiveTo: null,
  ...o,
})
const structure = (
  rates: FeeRateRow[],
  o: Partial<FeeStructureRow> = {}
): FeeStructureRow => ({
  id: "s",
  name: "Fee",
  branch: { id: "b", name: "Main" },
  course: {
    id: "c",
    name: "Class",
    status: "active",
    subjectName: "Maths",
    grades: [],
  },
  intake: null,
  isDefault: false,
  billingType: "recurring",
  frequency: "monthly",
  accessDurationMonths: null,
  overdueGraceDays: null,
  overdueAction: null,
  isActive: true,
  createdAt: "2027-01-01T00:00:00Z",
  rates,
  installmentOptions: [],
  activeEnrollments: 0,
  ...o,
})

describe("rates on a day", () => {
  test("the start day is included and the end day is not", () => {
    const r = rate({ effectiveFrom: "2027-03-01", effectiveTo: "2027-05-01" })
    expect([
      rateAppliesOn(r, "2027-02-28"),
      rateAppliesOn(r, "2027-03-01"),
      rateAppliesOn(r, "2027-04-30"),
      rateAppliesOn(r, "2027-05-01"),
    ]).toEqual([false, true, true, false])
  })
  test("an open-ended rate applies for ever after its start", () => {
    expect(rateAppliesOn(rate({}), "2099-01-01")).toBe(true)
  })
  test("the current rate prefers the all-grades one, then any that applies, then the next to start, then the latest that ended", () => {
    const all = rate({ id: "all", amount: "1500.00" })
    const g = rate({
      id: "g",
      gradeLevelId: "g1",
      gradeName: "Grade 1",
      amount: "1200.00",
    })
    expect(currentRate(structure([g, all]), "2027-06-01")?.id).toBe("all")
    expect(currentRate(structure([g]), "2027-06-01")?.id).toBe("g")
    const later = rate({ id: "later", effectiveFrom: "2027-09-01" })
    const early = rate({ id: "early", effectiveFrom: "2027-07-01" })
    expect(currentRate(structure([later, early]), "2027-06-01")?.id).toBe(
      "early"
    )
    const ended = rate({
      id: "e1",
      effectiveFrom: "2026-01-01",
      effectiveTo: "2026-06-01",
    })
    const ended2 = rate({
      id: "e2",
      effectiveFrom: "2026-06-01",
      effectiveTo: "2027-01-01",
    })
    expect(currentRate(structure([ended, ended2]), "2027-06-01")?.id).toBe("e2")
    expect(currentRate(structure([]), "2027-06-01")).toBeNull()
  })
})

describe("status", () => {
  test("inactive wins; scheduled only when nothing applies yet but a rate will; otherwise active", () => {
    expect(
      structureStatus(structure([rate({})], { isActive: false }), "2027-06-01")
    ).toBe("inactive")
    expect(
      structureStatus(
        structure([rate({ effectiveFrom: "2027-09-01" })]),
        "2027-06-01"
      )
    ).toBe("scheduled")
    expect(
      structureStatus(
        structure([rate({}), rate({ effectiveFrom: "2027-09-01" })]),
        "2027-06-01"
      )
    ).toBe("active")
    expect(
      structureStatus(
        structure([
          rate({ effectiveFrom: "2026-01-01", effectiveTo: "2026-02-01" }),
        ]),
        "2027-06-01"
      )
    ).toBe("active")
  })
})

describe("text", () => {
  test("amounts keep two decimals and group thousands", () => {
    expect(formatAmount("1500.00")).toBe("1,500.00")
    expect(formatAmount("45000.5")).toBe("45,000.50")
    expect(formatAmount("9999999999.99")).toBe("9,999,999,999.99")
  })
  test("today is a YYYY-MM-DD day in Sri Lanka", () => {
    expect(todayColombo(new Date("2027-03-01T20:00:00Z"))).toBe("2027-03-02")
    expect(todayColombo(new Date("2027-03-01T10:00:00Z"))).toBe("2027-03-01")
  })
})

describe("rateInForce", () => {
  test("only a rate in force that day counts: never an upcoming or an expired one", () => {
    const upcoming = structure([rate({ effectiveFrom: "2027-06-01" })])
    expect(rateInForce(upcoming, "2027-03-01")).toBeNull()
    const expired = structure([rate({ effectiveTo: "2027-02-01" })])
    expect(rateInForce(expired, "2027-03-01")).toBeNull()
  })
  test("one rate for all grades is exact", () => {
    expect(
      rateInForce(structure([rate({ amount: "1500.00" })]), "2027-03-01")
    ).toEqual({
      amount: "1500.00",
      exact: true,
    })
  })
  test("grade rates are a reference: the lowest in force, not exact", () => {
    const s = structure([
      rate({ gradeLevelId: "g6", amount: "2000.00" }),
      rate({ gradeLevelId: "g7", amount: "1800.00" }),
    ])
    expect(rateInForce(s, "2027-03-01")).toEqual({
      amount: "1800.00",
      exact: false,
    })
  })
})
