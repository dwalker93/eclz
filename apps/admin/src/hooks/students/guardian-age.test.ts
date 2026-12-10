import { describe, expect, test } from "bun:test"

import { ageOn, guardianAdvice, guardianNeed } from "./guardian-age"

describe("ageOn", () => {
  test("a birthday counts on its own day, not the day before", () => {
    expect(ageOn("2012-06-15", "2026-06-14")).toBe(13)
    expect(ageOn("2012-06-15", "2026-06-15")).toBe(14)
    expect(ageOn("2012-06-15", "2026-12-31")).toBe(14)
  })
  test("the month decides before the day does", () => {
    expect(ageOn("2012-06-30", "2026-07-01")).toBe(14)
    expect(ageOn("2012-07-01", "2026-06-30")).toBe(13)
  })
  test("a 29 February birthday counts from 1 March in a year without one", () => {
    expect(ageOn("2012-02-29", "2027-02-28")).toBe(14)
    expect(ageOn("2012-02-29", "2027-03-01")).toBe(15)
    expect(ageOn("2012-02-29", "2028-02-29")).toBe(16)
  })
  test("born today is 0; not-real, malformed and future dates are null", () => {
    expect(ageOn("2026-06-15", "2026-06-15")).toBe(0)
    expect(ageOn("2026-06-16", "2026-06-15")).toBeNull()
    expect(ageOn("2027-02-31", "2027-03-01")).toBeNull()
    expect(ageOn("2027-13-01", "2027-03-01")).toBeNull()
    expect(ageOn("", "2027-03-01")).toBeNull()
    expect(ageOn("15/06/2012", "2027-03-01")).toBeNull()
    expect(ageOn("2012-06-15", "not a day")).toBeNull()
  })
})

describe("guardianNeed", () => {
  test("exactly at the limit is old enough; one day short is not", () => {
    expect(guardianNeed("2012-06-15", "2026-06-15", 14)).toEqual({
      kind: "optional",
      age: 14,
    })
    expect(guardianNeed("2012-06-15", "2026-06-14", 14)).toEqual({
      kind: "required",
      age: 13,
    })
  })
  test("the organization's limit is used, not a fixed one", () => {
    const dob = "2012-06-15"
    expect(guardianNeed(dob, "2026-12-01", 14).kind).toBe("optional")
    expect(guardianNeed(dob, "2026-12-01", 15).kind).toBe("required")
    expect(guardianNeed(dob, "2026-12-01", 0).kind).toBe("optional")
  })
  test("no real date of birth yet is unknown, never a guess", () => {
    expect(guardianNeed("", "2026-12-01", 16)).toEqual({ kind: "unknown" })
    expect(guardianNeed("2027-01-01", "2026-12-01", 16)).toEqual({
      kind: "unknown",
    })
  })
})

describe("guardianAdvice", () => {
  test("names the limit and the age", () => {
    expect(guardianAdvice({ kind: "unknown" }, 14)).toContain("below age 14")
    expect(guardianAdvice({ kind: "required", age: 13 }, 14)).toBe(
      "Age 13 today, below 14: a parent with name, phone and address is required."
    )
    expect(guardianAdvice({ kind: "optional", age: 15 }, 14)).toBe(
      "Age 15 today: parent details are optional (required below age 14)."
    )
  })
})
