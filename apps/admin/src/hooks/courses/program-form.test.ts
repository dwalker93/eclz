import { describe, expect, test } from "bun:test"

import {
  emptyProgramForm,
  isCalendarDay,
  parseAmount,
  parseProgramForm,
} from "./program-form"
import type { ProgramFormState } from "./program-form"

const scheduled = (over: Partial<ProgramFormState> = {}): ProgramFormState => ({
  ...emptyProgramForm("b1"),
  name: "Photography Basics",
  subjectId: "s1",
  deliveryMode: "online",
  intakeName: "March intake",
  intakeStarts: "2027-03-15",
  feeAmount: "45000",
  ...over,
})
const selfPaced = (over: Partial<ProgramFormState> = {}) =>
  scheduled({
    learningMode: "self_paced",
    intakeName: "",
    intakeStarts: "",
    ...over,
  })
const errorsOf = (f: ProgramFormState) => {
  const r = parseProgramForm(f)
  if (r.ok) throw new Error("expected errors")
  return r.errors
}
const inputOf = (f: ProgramFormState) => {
  const r = parseProgramForm(f)
  if (!r.ok) throw new Error(`expected a request: ${JSON.stringify(r.errors)}`)
  return r.input
}

describe("parseProgramForm: the request", () => {
  test("a scheduled program carries its intake; blanks become nulls and the fee gets two decimals", () => {
    expect(inputOf(scheduled())).toEqual({
      name: "Photography Basics",
      branchId: "b1",
      subjectId: "s1",
      learningMode: "scheduled",
      deliveryMode: "online",
      capacity: null,
      status: "draft",
      intake: {
        name: "March intake",
        startsOn: "2027-03-15",
        endsOn: null,
        capacity: null,
      },
      fee: { amount: "45000.00", accessDurationMonths: null },
      lecturerId: null,
    })
  })
  test("a self-paced program sends no intake, even if intake fields were typed before switching", () => {
    const input = inputOf(
      selfPaced({
        intakeName: "stale",
        intakeStarts: "not a date",
        intakeEnds: "also not",
      })
    )
    expect("intake" in input).toBe(false)
    expect(input.learningMode).toBe("self_paced")
  })
  test("everything filled in is sent as typed, tidied", () => {
    const input = inputOf(
      scheduled({
        name: "  Photography   Basics ",
        capacity: "25",
        status: "active",
        intakeEnds: "2027-09-15",
        intakeCapacity: "20",
        feeName: " Photography  package ",
        feeAmount: "45,000.5",
        feeMonths: "6",
        lecturerId: "l1",
      })
    )
    expect(input.name).toBe("Photography Basics")
    expect([input.capacity, input.status, input.lecturerId]).toEqual([
      25,
      "active",
      "l1",
    ])
    expect(input.intake).toEqual({
      name: "March intake",
      startsOn: "2027-03-15",
      endsOn: "2027-09-15",
      capacity: 20,
    })
    expect(input.fee).toEqual({
      name: "Photography package",
      amount: "45000.50",
      accessDurationMonths: 6,
    })
  })
  test("a blank fee name is left out so the server names the fee after the subject", () => {
    expect("name" in inputOf(scheduled({ feeName: "   " })).fee).toBe(false)
  })
})

describe("parseProgramForm: what is refused", () => {
  test("an empty form names every required field", () => {
    expect(Object.keys(errorsOf({ ...emptyProgramForm() })).sort()).toEqual([
      "branchId",
      "feeAmount",
      "intakeName",
      "intakeStarts",
      "name",
      "subjectId",
    ])
  })
  test("a self-paced form does not ask for an intake", () => {
    expect(
      Object.keys(
        errorsOf({ ...emptyProgramForm(), learningMode: "self_paced" })
      ).sort()
    ).toEqual(["branchId", "feeAmount", "name", "subjectId"])
  })
  test("names are limited to 120 characters", () => {
    expect(errorsOf(scheduled({ name: "x".repeat(121) })).name).toBeDefined()
    expect(
      errorsOf(scheduled({ intakeName: "x".repeat(121) })).intakeName
    ).toBeDefined()
    expect(
      errorsOf(scheduled({ feeName: "x".repeat(121) })).feeName
    ).toBeDefined()
    expect(parseProgramForm(scheduled({ name: "x".repeat(120) })).ok).toBe(true)
  })
  test("capacities are whole numbers from 1", () => {
    for (const bad of ["0", "-1", "2.5", "abc", "1e3", "100001"]) {
      expect(errorsOf(scheduled({ capacity: bad })).capacity).toBeDefined()
      expect(
        errorsOf(scheduled({ intakeCapacity: bad })).intakeCapacity
      ).toBeDefined()
    }
    expect(
      parseProgramForm(scheduled({ capacity: "100000", intakeCapacity: "1" }))
        .ok
    ).toBe(true)
  })
  test("dates must be real and the end cannot precede the start", () => {
    expect(
      errorsOf(scheduled({ intakeStarts: "2027-02-31" })).intakeStarts
    ).toBeDefined()
    expect(
      errorsOf(scheduled({ intakeStarts: "15/03/2027" })).intakeStarts
    ).toBeDefined()
    expect(
      errorsOf(scheduled({ intakeEnds: "2027-13-01" })).intakeEnds
    ).toBeDefined()
    expect(
      errorsOf(scheduled({ intakeEnds: "2027-03-14" })).intakeEnds
    ).toBeDefined()
    expect(parseProgramForm(scheduled({ intakeEnds: "2027-03-15" })).ok).toBe(
      true
    ) // a one-day intake
  })
  test("access months are whole numbers from 1 to 600, or blank for lifetime", () => {
    for (const bad of ["0", "-1", "1.5", "x", "601"])
      expect(errorsOf(scheduled({ feeMonths: bad })).feeMonths).toBeDefined()
    expect(
      inputOf(scheduled({ feeMonths: "600" })).fee.accessDurationMonths
    ).toBe(600)
    expect(
      inputOf(scheduled({ feeMonths: "" })).fee.accessDurationMonths
    ).toBeNull()
  })
  test("a refused form sends nothing, whichever field is wrong", () => {
    expect(parseProgramForm(scheduled({ feeAmount: "0" })).ok).toBe(false)
  })
})

describe("parseAmount", () => {
  test("accepts amounts above zero with up to two decimals, commas and spaces allowed, and writes two decimals", () => {
    expect(parseAmount("45000")).toBe("45000.00")
    expect(parseAmount("45,000")).toBe("45000.00")
    expect(parseAmount(" 1 200.5 ")).toBe("1200.50")
    expect(parseAmount("0.50")).toBe("0.50")
    expect(parseAmount(".5")).toBeUndefined()
    expect(parseAmount("007")).toBe("7.00")
    expect(parseAmount("9999999999.99")).toBe("9999999999.99")
    expect(parseAmount("00000000001.5")).toBe("1.50")
    expect(parseAmount("10000000000")).toBeUndefined()
    expect(parseAmount("00000")).toBeUndefined()
  })
  test("refuses malformed grouping instead of reading it as another amount", () => {
    for (const bad of [
      "1,50",
      "12,34",
      "1,2345",
      "1,,200",
      ",200",
      "1 20",
      "1,200,5",
    ]) {
      expect(parseAmount(bad)).toBeUndefined()
    }
    expect(parseAmount("1,200")).toBe("1200.00")
    expect(parseAmount("1 200.5")).toBe("1200.50")
    expect(parseAmount("12,345,678.9")).toBe("12345678.90")
  })
  test("refuses zero, negatives, extra decimals, text and amounts too large", () => {
    for (const bad of [
      "",
      "0",
      "0.00",
      "000",
      "-5",
      "1.234",
      "abc",
      "1e3",
      "1.",
      "10000000000",
      "99999999999.99",
      "LKR 5",
    ])
      expect(parseAmount(bad)).toBeUndefined()
  })
})

describe("isCalendarDay", () => {
  test("knows leap days and month lengths", () => {
    expect(isCalendarDay("2028-02-29")).toBe(true)
    expect(isCalendarDay("2027-02-29")).toBe(false)
    expect(isCalendarDay("2027-04-31")).toBe(false)
    expect(isCalendarDay("2027-4-3")).toBe(false)
  })
})
