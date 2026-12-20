import { describe, expect, test } from "bun:test"

import {
  ALL,
  branchFilterOptions,
  clampPage,
  courseFilterOptions,
  dateRangeError,
  dayText,
  hasActiveFilters,
  markedText,
  nextTab,
  pageCount,
  phaseReason,
  sessionListQuery,
  sessionPhase,
  shownRange,
  tabCount,
  timeRange,
  timeText,
} from "./attendance-view"
import type { OptionCourse, SessionListParams } from "./types"

const base: SessionListParams = { tab: "today", page: 0, search: "", branchId: ALL, courseId: ALL, from: "", to: "" }

describe("sessionListQuery", () => {
  test("sends the tab and a page's limit and offset, and leaves empty filters out", () => {
    expect(sessionListQuery(base).toString()).toBe("tab=today&limit=20&offset=0")
    expect(sessionListQuery({ ...base, tab: "past", page: 2 }).toString()).toBe("tab=past&limit=20&offset=40")
  })
  test("a negative page is the first page", () => {
    expect(sessionListQuery({ ...base, page: -3 }).get("offset")).toBe("0")
  })
  test("trims and cuts the search at 100 characters", () => {
    expect(sessionListQuery({ ...base, search: "  maths  " }).get("q")).toBe("maths")
    expect(sessionListQuery({ ...base, search: "x".repeat(150) }).get("q")?.length).toBe(100)
    expect(sessionListQuery({ ...base, search: "   " }).has("q")).toBe(false)
  })
  test("sends branch and course filters, but not 'all'", () => {
    const qs = sessionListQuery({ ...base, branchId: "b1", courseId: "c1" })
    expect(qs.get("branchId")).toBe("b1")
    expect(qs.get("courseId")).toBe("c1")
    expect(sessionListQuery(base).has("branchId")).toBe(false)
    expect(sessionListQuery(base).has("courseId")).toBe(false)
  })
  test("sends a day only when it is a whole day", () => {
    const qs = sessionListQuery({ ...base, from: "2026-12-01", to: "2026-12" })
    expect(qs.get("from")).toBe("2026-12-01")
    expect(qs.has("to")).toBe(false)
  })
})

describe("filters and ranges", () => {
  test("hasActiveFilters ignores the tab", () => {
    expect(hasActiveFilters(base)).toBe(false)
    expect(hasActiveFilters({ ...base, search: " a " })).toBe(true)
    expect(hasActiveFilters({ ...base, search: "  " })).toBe(false)
    expect(hasActiveFilters({ ...base, branchId: "b" })).toBe(true)
    expect(hasActiveFilters({ ...base, courseId: "c" })).toBe(true)
    expect(hasActiveFilters({ ...base, from: "2026-12-01" })).toBe(true)
    expect(hasActiveFilters({ ...base, to: "2026-12-01" })).toBe(true)
  })
  test("dateRangeError only for a start after the end", () => {
    expect(dateRangeError("2026-12-02", "2026-12-01")).not.toBeNull()
    expect(dateRangeError("2026-12-01", "2026-12-01")).toBeNull()
    expect(dateRangeError("", "2026-12-01")).toBeNull()
    expect(dateRangeError("2026-12-02", "")).toBeNull()
  })
  test("paging", () => {
    expect(pageCount(0)).toBe(1)
    expect(pageCount(20)).toBe(1)
    expect(pageCount(21)).toBe(2)
    expect(clampPage(5, 21)).toBe(1)
    expect(clampPage(-1, 21)).toBe(0)
    expect(shownRange(1, 20, 53)).toEqual({ from: 21, to: 40, total: 53 })
    expect(shownRange(0, 0, 0)).toBeNull()
    expect(shownRange(0, 0, 5)).toBeNull()
  })
  test("nextTab wraps and ignores other keys", () => {
    expect(nextTab("today", "ArrowRight")).toBe("upcoming")
    expect(nextTab("cancelled", "ArrowRight")).toBe("today")
    expect(nextTab("today", "ArrowLeft")).toBe("cancelled")
    expect(nextTab("today", "Enter")).toBeNull()
  })
  test("tabCount is null until counts are known", () => {
    expect(tabCount(undefined, "today")).toBeNull()
    expect(tabCount({ today: 2, upcoming: 0, past: 5, cancelled: 1 }, "past")).toBe(5)
    expect(tabCount({ today: 0, upcoming: 0, past: 0, cancelled: 0 }, "today")).toBe(0)
  })
})

describe("options", () => {
  const courses = [
    { id: "c1", name: "Maths", branchId: "b1" },
    { id: "c2", name: "English", branchId: "b2" },
  ] as OptionCourse[]
  test("branch options start with all", () => {
    expect(branchFilterOptions(undefined)).toEqual([{ value: ALL, label: "All branches" }])
    expect(branchFilterOptions([{ id: "b1", name: "Colombo" }])[1]).toEqual({ value: "b1", label: "Colombo" })
  })
  test("course options follow the chosen branch", () => {
    expect(courseFilterOptions(courses, ALL).map((o) => o.value)).toEqual([ALL, "c1", "c2"])
    expect(courseFilterOptions(courses, "b2").map((o) => o.value)).toEqual([ALL, "c2"])
    expect(courseFilterOptions(undefined, ALL)).toEqual([{ value: ALL, label: "All courses" }])
  })
})

describe("wording", () => {
  test("times", () => {
    expect(timeText("09:00:00")).toBe("09:00")
    expect(timeText("09:00")).toBe("09:00")
    expect(timeText("9am")).toBe("9am")
    expect(timeRange({ startsAt: "09:00:00", endsAt: "11:30:00" })).toBe("09:00–11:30")
  })
  test("days", () => {
    expect(dayText("2026-12-16")).toBe("16 Dec 2026")
    expect(dayText("2026-01-05")).toBe("5 Jan 2026")
    expect(dayText("2026-13-05")).toBe("2026-13-05")
    expect(dayText("soon")).toBe("soon")
  })
  test("marked text", () => {
    expect(markedText({ expected: 20, unmarked: 8 })).toBe("12 of 20 marked")
  })
})

describe("sessionPhase", () => {
  test("cancelled wins over the day", () => {
    expect(sessionPhase({ status: "cancelled", sessionDate: "2026-12-20" }, "2026-12-16")).toBe("cancelled")
    expect(sessionPhase({ status: "cancelled", sessionDate: "2026-12-16" }, null)).toBe("cancelled")
  })
  test("a later day is future; the same day and earlier are open", () => {
    expect(sessionPhase({ status: "scheduled", sessionDate: "2026-12-17" }, "2026-12-16")).toBe("future")
    expect(sessionPhase({ status: "scheduled", sessionDate: "2026-12-16" }, "2026-12-16")).toBe("open")
    expect(sessionPhase({ status: "held", sessionDate: "2026-12-01" }, "2026-12-16")).toBe("open")
  })
  test("an unknown day is not open", () => {
    expect(sessionPhase({ status: "scheduled", sessionDate: "2026-12-16" }, null)).toBe("unknown")
  })
  test("reasons", () => {
    expect(phaseReason("open", "2026-12-16")).toBeNull()
    expect(phaseReason("future", "2026-12-17")).toBe("Attendance opens on 17 Dec 2026.")
    expect(phaseReason("cancelled", "2026-12-17")).toContain("cancelled")
    expect(phaseReason("unknown", "2026-12-17")).toContain("Waiting")
  })
})

import { countsKey } from "./attendance-view"

describe("countsKey", () => {
  const base = { search: "math", branchId: "b1", courseId: "c1", from: "2026-12-01", to: "2026-12-31" }
  test("is the same for the same filters, whatever the spacing of the search", () => {
    expect(countsKey(base)).toBe(countsKey({ ...base, search: " math " }))
  })
  test("changes with every filter the counts depend on", () => {
    for (const change of [{ search: "sci" }, { branchId: "b2" }, { courseId: "c2" }, { from: "2026-11-01" }, { to: "2027-01-01" }]) {
      expect(countsKey({ ...base, ...change })).not.toBe(countsKey(base))
    }
  })
  test("moving a value to another field is a different key", () => {
    expect(countsKey({ ...base, branchId: "x", courseId: "" })).not.toBe(countsKey({ ...base, branchId: "", courseId: "x" }))
  })
})
