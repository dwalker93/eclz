import { describe, expect, test } from "bun:test"

import { countsText, enrolledCourses, rateText, sessionsText, studentAttendanceQuery, studentRangeProblem } from "./student-attendance"

describe("studentAttendanceQuery", () => {
  test("nothing chosen sends nothing", () => {
    expect(studentAttendanceQuery({ courseId: "", from: "", to: "" }).toString()).toBe("")
  })
  test("the course and the first day go as they are", () => {
    expect(studentAttendanceQuery({ courseId: "c1", from: "2026-12-01", to: "" }).toString()).toBe("courseId=c1&from=2026-12-01")
  })
  test("the last day is inclusive: it is sent as the day after", () => {
    expect(studentAttendanceQuery({ courseId: "", from: "", to: "2026-12-31" }).get("to")).toBe("2027-01-01")
    expect(studentAttendanceQuery({ courseId: "", from: "", to: "2026-02-28" }).get("to")).toBe("2026-03-01")
  })
  test("a day that is not whole is left out", () => {
    expect(studentAttendanceQuery({ courseId: "", from: "2026-12", to: "soon" }).toString()).toBe("")
  })
})

describe("wording", () => {
  test("range problem only for a start after the end", () => {
    expect(studentRangeProblem("2026-12-02", "2026-12-01")).not.toBeNull()
    expect(studentRangeProblem("2026-12-01", "2026-12-01")).toBeNull()
    expect(studentRangeProblem("", "2026-12-01")).toBeNull()
    expect(studentRangeProblem("2026-12-02", "")).toBeNull()
  })
  test("rate", () => {
    expect(rateText(null)).toBe("—")
    expect(rateText(0)).toBe("0%")
    expect(rateText(92.5)).toBe("92.5%")
  })
  test("counts and sessions", () => {
    expect(countsText({ present: 12, late: 2, absent: 1, excused: 0 })).toBe("12 present · 2 late · 1 absent · 0 excused")
    expect(sessionsText(0)).toBe("No sessions marked")
    expect(sessionsText(1)).toBe("1 session marked")
    expect(sessionsText(18)).toBe("18 sessions marked")
  })
})

describe("enrolledCourses", () => {
  const row = (id: string, name: string, branch = "Main") => ({ course: { id, name, kind: "class", status: "active", branch: { id: "b", name: branch } } }) as never
  test("each course once, by name", () => {
    expect(enrolledCourses([row("c2", "Science"), row("c1", "Maths"), row("c2", "Science")]).map((c) => c.id)).toEqual(["c1", "c2"])
  })
  test("name order wins over id order", () => {
    expect(enrolledCourses([row("a", "Zoology"), row("b", "Algebra")]).map((c) => c.id)).toEqual(["b", "a"])
  })
  test("same name falls back to the id; branch name is kept", () => {
    const out = enrolledCourses([row("b", "Maths", "Kandy"), row("a", "Maths")])
    expect(out.map((c) => c.id)).toEqual(["a", "b"])
    expect(out[1]?.branchName).toBe("Kandy")
  })
  test("no enrolments, no courses", () => {
    expect(enrolledCourses([])).toEqual([])
  })
})

import { appliedRange } from "./student-attendance"

describe("appliedRange", () => {
  const last = { from: "2026-12-01", to: "2026-12-10" }
  test("a range in order is used as typed", () => {
    expect(appliedRange("2026-11-01", "2026-11-30", last)).toEqual({ from: "2026-11-01", to: "2026-11-30" })
    expect(appliedRange("2026-11-05", "2026-11-05", last)).toEqual({ from: "2026-11-05", to: "2026-11-05" })
  })
  test("a reversed pair keeps the last good range, not the whole record", () => {
    expect(appliedRange("2026-12-20", "2026-12-05", last)).toEqual(last)
  })
  test("cleared days are a valid range (the whole record), and one open end is fine", () => {
    expect(appliedRange("", "", last)).toEqual({ from: "", to: "" })
    expect(appliedRange("2026-12-20", "", last)).toEqual({ from: "2026-12-20", to: "" })
    expect(appliedRange("", "2026-12-05", last)).toEqual({ from: "", to: "2026-12-05" })
  })
})
