import { describe, expect, test } from "bun:test"

import {
  branchOptions,
  clampPage,
  courseOptions,
  createdOn,
  failedOptionLists,
  gradeCell,
  gradeOptions,
  hasActiveFilters,
  optionFailureMessage,
  pageCount,
  shownRange,
  STUDENT_PAGE_SIZE,
  studentListQuery,
  summaryCards,
} from "./student-directory"
import type { StudentSummary } from "./types"

const base = { search: "", page: 0 }

describe("the list request", () => {
  test("asks for one page, and leaves out a filter that is all or empty", () => {
    expect(studentListQuery(base).toString()).toBe("limit=20&offset=0")
    expect(
      studentListQuery({ ...base, status: "all", branchId: "", gradeLevelId: undefined, courseId: "all" }).toString()
    ).toBe("limit=20&offset=0")
  })
  test("the offset follows the page, and each filter and the search are sent", () => {
    const qs = studentListQuery({
      search: "ana",
      page: 3,
      status: "suspended",
      branchId: "b1",
      gradeLevelId: "none",
      courseId: "c1",
    })
    expect(qs.get("offset")).toBe(String(3 * STUDENT_PAGE_SIZE))
    expect(qs.get("limit")).toBe(String(STUDENT_PAGE_SIZE))
    expect(
      [qs.get("q"), qs.get("status"), qs.get("branchId"), qs.get("gradeLevelId"), qs.get("courseId")]
    ).toEqual(["ana", "suspended", "b1", "none", "c1"])
  })
  test("a negative page asks for the first", () => {
    expect(studentListQuery({ ...base, page: -2 }).get("offset")).toBe("0")
  })
  test("filters are active when the search or any filter is set", () => {
    expect(hasActiveFilters({ search: "", status: "all" })).toBe(false)
    expect(hasActiveFilters({ search: "a" })).toBe(true)
    expect(hasActiveFilters({ search: "", gradeLevelId: "none" })).toBe(true)
    expect(hasActiveFilters({ search: "", courseId: "c" })).toBe(true)
  })
})

describe("paging", () => {
  test("pages are counted from the total, with at least one", () => {
    expect([0, 1, 20, 21, 40, 41].map(pageCount)).toEqual([1, 1, 1, 2, 2, 3])
  })
  test("a page past the end falls back to the last one", () => {
    expect(clampPage(5, 41)).toBe(2)
    expect(clampPage(1, 41)).toBe(1)
    expect(clampPage(3, 0)).toBe(0)
    expect(clampPage(-1, 41)).toBe(0)
  })
  test("the range shown is the rows of the page, or nothing", () => {
    expect(shownRange(0, 20, 53)).toEqual({ from: 1, to: 20, total: 53 })
    expect(shownRange(2, 13, 53)).toEqual({ from: 41, to: 53, total: 53 })
    expect(shownRange(0, 0, 0)).toBeNull()
  })
})

describe("the created date", () => {
  test("is the day in the organization's zone, which can differ from UTC", () => {
    const at = "2027-02-28T19:00:00.000Z"
    expect(createdOn(at, "Asia/Colombo")).toBe("2027-03-01")
    expect(createdOn(at, "UTC")).toBe("2027-02-28")
    expect(createdOn(at, "Pacific/Pago_Pago")).toBe("2027-02-28")
  })
  test("is null until the zone is known, for a zone Intl rejects and for a bad timestamp", () => {
    expect(createdOn("2027-03-01T00:00:00Z", null)).toBeNull()
    expect(createdOn("2027-03-01T00:00:00Z", undefined)).toBeNull()
    expect(createdOn("2027-03-01T00:00:00Z", "Not/AZone")).toBeNull()
    expect(createdOn("not a date", "UTC")).toBeNull()
  })
})

describe("the grade cell", () => {
  test("shows the grade and its stage", () => {
    expect(gradeCell({ gradeName: "Grade 6", gradeStage: "primary", status: "active" })).toEqual({
      primary: "Grade 6",
      secondary: expect.any(String),
    })
    expect(gradeCell({ gradeName: "Grade 6", gradeStage: "primary", status: "active" }).secondary.length).toBeGreaterThan(0)
    expect(gradeCell({ gradeName: "Grade 6", gradeStage: null, status: "active" }).secondary).toBe("")
  })
  test("says why there is no grade", () => {
    expect(gradeCell({ gradeName: null, gradeStage: null, status: "active" })).toEqual({
      primary: "No grade",
      secondary: "Not set for today",
    })
    expect(gradeCell({ gradeName: null, gradeStage: null, status: "alumni" }).secondary).toBe(
      "Alumni"
    )
  })
})

describe("the summary cards", () => {
  const s: StudentSummary = {
    total: 1,
    active: 1,
    newThisMonth: 0,
    belowGuardianAge: 4,
    portalLinked: 7,
    guardianRequiredBelowAge: 14,
  }
  test("take their values from the counts, and the guardian card is named after the organization's limit", () => {
    const cards = summaryCards(s)
    expect(cards.map((c) => [c.key, c.value])).toEqual([
      ["active", 1],
      ["newThisMonth", 0],
      ["belowGuardianAge", 4],
      ["portalLinked", 7],
    ])
    expect(cards[2]!.label).toBe("Under 14")
    expect(cards[2]!.hint).toBe("Guardian required below age 14")
    expect(summaryCards({ ...s, guardianRequiredBelowAge: 16 })[2]!.label).toBe("Under 16")
    expect(cards[0]!.hint).toBe("1 student profile")
    expect(summaryCards({ ...s, total: 12 })[0]!.hint).toBe("12 student profiles")
  })
  test("have no values, and no invented limit, until the counts are known", () => {
    const cards = summaryCards(undefined)
    expect(cards.map((c) => c.value)).toEqual([null, null, null, null])
    expect(cards[2]!.label).toBe("Below guardian age")
  })
})

describe("the filter options", () => {
  test("start with all, then what the server lists", () => {
    expect(branchOptions(undefined)).toEqual([{ value: "all", label: "All branches" }])
    expect(branchOptions([{ id: "b1", name: "Kandy" }])).toEqual([
      { value: "all", label: "All branches" },
      { value: "b1", label: "Kandy" },
    ])
    expect(gradeOptions([{ id: "g1", name: "Grade 6" }]).map((o) => o.value)).toEqual(["all", "none", "g1"])
    expect(courseOptions([{ id: "c1", name: "Maths", branch: { name: "Kandy" } }])[1]).toEqual({
      value: "c1",
      label: "Maths · Kandy",
    })
  })
})

describe("filter lists that failed to load", () => {
  const ok = { isError: false }
  const bad = { isError: true }

  test("names only the lists in the error state", () => {
    expect(failedOptionLists({ branches: ok, grades: ok, courses: ok })).toEqual([])
    expect(failedOptionLists({ branches: bad, grades: ok, courses: ok })).toEqual(["branches"])
    expect(failedOptionLists({ branches: ok, grades: bad, courses: bad })).toEqual([
      "grades",
      "courses",
    ])
  })

  test("a failed refresh still counts when the list holds earlier data", () => {
    const withData = { isError: true, data: [{ id: "b1", name: "Colombo" }] }
    expect(failedOptionLists({ branches: withData, grades: ok, courses: ok })).toEqual(["branches"])
    expect(branchOptions(withData.data).map((o) => o.label)).toEqual(["All branches", "Colombo"])
  })

  test("the message reads naturally for one, two and three lists", () => {
    expect(optionFailureMessage([])).toBeNull()
    expect(optionFailureMessage(["branches"])).toBe("Could not load the branches for the filters.")
    expect(optionFailureMessage(["branches", "grades"])).toBe(
      "Could not load the branches and grades for the filters."
    )
    expect(optionFailureMessage(["branches", "grades", "courses"])).toBe(
      "Could not load the branches, grades and courses for the filters."
    )
  })
})
