import { describe, expect, test } from "bun:test"

import { instantInZone, markEntries, type RosterRow } from "./teaching-exams"

const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({ studentId: id, studentNo: id, name: id, courseName: "C", marks: null, grade: null, remarks: null, state: "not_entered", attempts: 0, ...over })

describe("markEntries", () => {
  const rows = [row("a"), row("b", { marks: "40.00", state: "unreleased", remarks: "Good" }), row("c", { marks: "10.00", state: "released" })]

  test("sends only changed rows, keeps saved remarks, and leaves released rows alone", () => {
    const out = markEntries(rows, { a: { marks: "", grade: "", remarks: "" }, b: { marks: "41", grade: "", remarks: "Good" }, c: { marks: "50", grade: "", remarks: "" } }, "50.00")
    expect(out.entries).toEqual([{ studentId: "b", marks: "41", remarks: "Good" }])
  })

  test("a blank mark with other changes is refused, as is one above the total", () => {
    expect(markEntries(rows, { a: { marks: "", grade: "A", remarks: "" } }, "50").problem).toContain("Enter marks")
    expect(markEntries(rows, { a: { marks: "51", grade: "", remarks: "" } }, "50").problem).toContain("from 0 to 50")
    expect(markEntries(rows, { a: { marks: "0", grade: "", remarks: "" } }, "50").entries).toEqual([{ studentId: "a", marks: "0" }])
  })
})

describe("instantInZone", () => {
  test("reads the time on the organization's clock", () => {
    expect(instantInZone("2027-01-05T09:00", "Asia/Colombo")).toBe("2027-01-05T03:30:00.000Z")
    expect(instantInZone("", "Asia/Colombo")).toBeNull()
  })

  test("a time skipped by the clocks going forward is not accepted", () => {
    expect(instantInZone("2027-03-14T02:30", "America/New_York")).toBeNull()
  })
})
