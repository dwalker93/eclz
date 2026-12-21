import { describe, expect, test } from "bun:test"

import { EXAM_PICKER_LIMIT, RESULT_PAGE_SIZE, canOverride, currentRow, examPickerQuery, hasActiveFilters, marksText, resultActions, rosterQuery } from "./results-view"
import type { RosterParams, RosterRow } from "./types"

const params = (over: Partial<RosterParams> = {}): RosterParams => ({ examId: "e1", page: 0, search: "", courseId: "all", branchId: "all", state: "all", source: "all", ...over })

describe("rosterQuery", () => {
  test("a plain page asks for the first rows only", () => {
    expect(Object.fromEntries(rosterQuery(params()))).toEqual({ limit: String(RESULT_PAGE_SIZE), offset: "0" })
  })
  test("pages move the offset, and a negative page is the first", () => {
    expect(rosterQuery(params({ page: 2 })).get("offset")).toBe("40")
    expect(rosterQuery(params({ page: -3 })).get("offset")).toBe("0")
  })
  test("search is trimmed and cut at 100 characters; chosen filters are sent, empty ones are not", () => {
    const qs = rosterQuery(params({ search: `  ${"x".repeat(150)} `, courseId: "c1", branchId: "b1", state: "not_entered", source: "attempt" }))
    expect(qs.get("q")).toBe("x".repeat(100))
    expect([qs.get("courseId"), qs.get("branchId"), qs.get("state"), qs.get("source")]).toEqual(["c1", "b1", "not_entered", "attempt"])
    const blank = rosterQuery(params({ search: "   ", courseId: "", state: "" }))
    expect([blank.has("q"), blank.has("courseId"), blank.has("state")]).toEqual([false, false, false])
  })
})

describe("hasActiveFilters", () => {
  test("a search or any chosen filter narrows the list", () => {
    expect(hasActiveFilters(params())).toBe(false)
    expect(hasActiveFilters(params({ search: " " }))).toBe(false)
    expect(hasActiveFilters(params({ search: "a" }))).toBe(true)
    expect(hasActiveFilters(params({ courseId: "c1" }))).toBe(true)
    expect(hasActiveFilters(params({ branchId: "b1" }))).toBe(true)
    expect(hasActiveFilters(params({ state: "released" }))).toBe(true)
    expect(hasActiveFilters(params({ source: "manual" }))).toBe(true)
  })
})

describe("marksText", () => {
  test("shows marks over the total, the marks alone without a total, and a dash before entry", () => {
    expect(marksText("40.00", "50.00")).toBe("40.00 / 50.00")
    expect(marksText("40.00", null)).toBe("40.00")
    expect(marksText(null, "50.00")).toBe("–")
  })
})

describe("examPickerQuery", () => {
  test("asks only for started exams, with the title search trimmed and cut", () => {
    expect(Object.fromEntries(examPickerQuery(""))).toEqual({ started: "true", limit: "50" })
    expect(examPickerQuery("  maths ").get("q")).toBe("maths")
    expect(examPickerQuery("x".repeat(150)).get("q")).toBe("x".repeat(100))
  })
})

describe("resultActions", () => {
  const s = (entered: number, released: number) => ({ entered, released })
  test("marks are entered by hand for a started paper exam only", () => {
    expect(resultActions({ mode: "paper", status: "published" }, s(0, 0), false).enterMarks).toBe(true)
    expect(resultActions({ mode: "paper", status: "closed" }, s(0, 0), false).enterMarks).toBe(true)
    expect(resultActions({ mode: "paper", status: "draft" }, s(0, 0), false).enterMarks).toBe(false)
    expect(resultActions({ mode: "online_mcq", status: "published" }, s(0, 0), false).enterMarks).toBe(false)
  })
  test("only a published exam is closed", () => {
    expect(resultActions({ mode: "paper", status: "published" }, s(0, 0), true).close).toBe(true)
    expect(resultActions({ mode: "paper", status: "closed" }, s(0, 0), true).close).toBe(false)
  })
  test("release needs a closed exam, the permission and results still waiting", () => {
    const closed = { mode: "paper", status: "closed" } as const
    expect(resultActions(closed, s(3, 1), true)).toMatchObject({ release: true, waiting: 2 })
    expect(resultActions(closed, s(3, 3), true).release).toBe(false)
    expect(resultActions(closed, s(0, 0), true).release).toBe(false)
    expect(resultActions(closed, s(3, 1), false).release).toBe(false)
    expect(resultActions({ mode: "paper", status: "published" }, s(3, 1), true).release).toBe(false)
  })
})

describe("canOverride", () => {
  test("a released online result only", () => {
    expect(canOverride({ mode: "online_mcq" }, "released")).toBe(true)
    expect(canOverride({ mode: "online_mcq" }, "unreleased")).toBe(false)
    expect(canOverride({ mode: "online_mcq" }, "not_entered")).toBe(false)
    expect(canOverride({ mode: "paper" }, "released")).toBe(false)
  })
})

describe("currentRow", () => {
  const stale: RosterRow = { studentId: "s1", studentNo: "S-1", name: "Ann", courseId: "c", courseName: "Maths", branchId: "b", branchName: "Main", marks: "30.00", grade: "B", remarks: "neat", source: "manual", state: "unreleased", releasedAt: null, attempts: 0 }
  const result = { marks: "42.00", grade: "A", remarks: "better", source: "manual_override" as const, releasedAt: "2027-03-01T00:00:00Z", updatedAt: "2027-03-01T00:00:00Z", attemptId: null }

  test("with no detail yet the register row stands", () => {
    expect(currentRow(stale, undefined)).toBe(stale)
  })

  test("the result read now wins: marks, grade, remarks, source, and the release state that gates the actions", () => {
    expect(currentRow(stale, { result: result as never })).toEqual({ ...stale, marks: "42.00", grade: "A", remarks: "better", source: "manual_override", releasedAt: "2027-03-01T00:00:00Z", state: "released" })
    expect(currentRow(stale, { result: { ...result, releasedAt: null } as never }).state).toBe("unreleased")
  })

  test("a result that is gone is not entered", () => {
    expect(currentRow(stale, { result: null })).toEqual({ ...stale, marks: null, grade: null, remarks: null, source: null, releasedAt: null, state: "not_entered" })
  })

  test("the exam picker asks for a known page size", () => {
    expect(EXAM_PICKER_LIMIT).toBe(50)
    expect(examPickerQuery("").get("limit")).toBe(String(EXAM_PICKER_LIMIT))
  })
})
