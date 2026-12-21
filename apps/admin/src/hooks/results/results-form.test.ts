import { describe, expect, test } from "bun:test"

import { MAX_ENTRIES, marksDrafts, validateMarks, validateOverride } from "./results-form"
import type { MarksDraft } from "./results-form"
import type { RosterRow } from "./types"

const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  studentId: id,
  studentNo: `S-${id}`,
  name: `Student ${id}`,
  courseId: "c1",
  courseName: "Maths",
  branchId: "b1",
  branchName: "Main",
  marks: null,
  grade: null,
  remarks: null,
  source: null,
  state: "not_entered",
  releasedAt: null,
  attempts: 0,
  ...over,
})
const rows = [
  row("a"),
  row("b", { marks: "30.00", grade: "B", remarks: "neat", state: "unreleased", source: "manual" }),
  row("c", { marks: "45.00", state: "released", source: "manual" }),
]
const edit = (drafts: MarksDraft[], id: string, patch: Partial<MarksDraft>) => drafts.map((d) => (d.studentId === id ? { ...d, ...patch } : d))

describe("marksDrafts", () => {
  test("start from the saved marks and grade, blank when none", () => {
    expect(marksDrafts(rows).map((d) => [d.studentId, d.state, d.marks, d.grade, d.remarks])).toEqual([
      ["a", "not_entered", "", "", ""],
      ["b", "unreleased", "30.00", "B", "neat"],
      ["c", "released", "45.00", "", ""],
    ])
  })
})

describe("validateMarks", () => {
  const start = marksDrafts(rows)
  test("only the rows that changed are sent, with trimmed text", () => {
    const now = edit(edit(start, "a", { marks: " 40 ", grade: " A ", remarks: " good " }), "b", { marks: "31" })
    const r = validateMarks(start, now, "50.00", "")
    expect(r.body).toEqual({ entries: [{ studentId: "a", marks: "40", grade: "A", remarks: "good" }, { studentId: "b", marks: "31", grade: "B", remarks: "neat" }] })
  })
  test("a saved grade and remarks go back with a changed row, so a marks edit does not wipe them", () => {
    expect(validateMarks(start, edit(start, "b", { marks: "35" }), "50", "").body?.entries).toEqual([{ studentId: "b", marks: "35", grade: "B", remarks: "neat" }])
  })
  test("clearing a saved remark is a change", () => {
    expect(validateMarks(start, edit(start, "b", { remarks: "" }), "50", "").body?.entries).toEqual([{ studentId: "b", marks: "30.00", grade: "B" }])
  })
  test("a row left blank is skipped, never sent as zero, and an unchanged row is not sent", () => {
    const r = validateMarks(start, edit(start, "a", { marks: "10" }), "50.00", "")
    expect(r.body?.entries.map((e) => e.studentId)).toEqual(["a"])
  })
  test("a grade change alone is a change, and the same marks written differently are not", () => {
    expect(validateMarks(start, edit(start, "b", { grade: "A" }), "50.00", "").body?.entries).toEqual([{ studentId: "b", marks: "30.00", grade: "A", remarks: "neat" }])
    expect(validateMarks(start, edit(start, "b", { marks: " 30.00 " }), "50.00", "").errors?.form).toBeDefined()
  })
  test("grade or remarks without marks is refused for that student", () => {
    expect(validateMarks(start, edit(start, "a", { grade: "A" }), "50.00", "").errors?.rows.a?.marks).toBeDefined()
    expect(validateMarks(start, edit(start, "a", { remarks: "late" }), "50.00", "").errors?.rows.a?.marks).toBeDefined()
    // the message names the missing marks, not a decimals problem
    expect(validateMarks(start, edit(start, "a", { grade: "A" }), "50.00", "").errors?.rows.a?.marks).toBe("Enter the marks for this student.")
  })
  test("nothing changed is not a save", () => {
    expect(validateMarks(start, start, "50.00", "").errors?.form).toContain("Nothing to save")
  })
  test("marks are within 0 and the total, with at most two decimals", () => {
    for (const bad of ["x", "-1", "1.234", "50.01", "1234567"]) expect(validateMarks(start, edit(start, "a", { marks: bad }), "50.00", "").errors?.rows.a?.marks).toBeDefined()
    for (const ok of ["0", "50", "50.00", "49.99", "0.5"]) expect(validateMarks(start, edit(start, "a", { marks: ok }), "50.00", "").errors).toBeNull()
    expect(validateMarks(start, edit(start, "a", { marks: "999" }), null, "").errors).toBeNull()
  })
  test("grade and remarks are limited", () => {
    expect(validateMarks(start, edit(start, "a", { marks: "1", grade: "x".repeat(11) }), "50", "").errors?.rows.a?.grade).toBeDefined()
    expect(validateMarks(start, edit(start, "a", { marks: "1", grade: "x".repeat(10) }), "50", "").errors).toBeNull()
    expect(validateMarks(start, edit(start, "a", { marks: "1", remarks: "x".repeat(301) }), "50", "").errors?.rows.a?.remarks).toBeDefined()
    expect(validateMarks(start, edit(start, "a", { marks: "1", remarks: "x".repeat(300) }), "50", "").errors).toBeNull()
  })
  test("changing a released result needs a reason, which is sent; other changes send none", () => {
    const changed = edit(start, "c", { marks: "46" })
    expect(validateMarks(start, changed, "50", "").errors?.reason).toBeDefined()
    expect(validateMarks(start, changed, "50", "   ").errors?.reason).toBeDefined()
    expect(validateMarks(start, changed, "50", "x".repeat(301)).errors?.reason).toBeDefined()
    expect(validateMarks(start, changed, "50", " Recount ").body).toEqual({ entries: [{ studentId: "c", marks: "46" }], reason: "Recount" })
    const open = validateMarks(start, edit(start, "b", { marks: "31" }), "50", "ignored")
    expect(open.body && "reason" in open.body).toBe(false)
  })
  test("a reason is not asked for while other fields are still wrong", () => {
    const r = validateMarks(start, edit(edit(start, "c", { marks: "46" }), "a", { marks: "x" }), "50", "")
    expect(r.errors?.reason).toBeUndefined()
    expect(r.errors?.rows.a?.marks).toBeDefined()
  })
  test("at most 500 students are saved at once", () => {
    const many = Array.from({ length: MAX_ENTRIES + 1 }, (_, i) => row(`s${i}`))
    const s = marksDrafts(many)
    const now = s.map((d) => ({ ...d, marks: "1" }))
    expect(validateMarks(s, now, "50", "").errors?.form).toContain("500")
    expect(validateMarks(s.slice(0, MAX_ENTRIES), now.slice(0, MAX_ENTRIES), "50", "").errors).toBeNull()
  })
})

describe("validateOverride", () => {
  const ok = { marks: " 1.5 ", remarks: " rechecked ", reason: " Recheck " }
  test("a good change becomes the request with trimmed text", () => {
    expect(validateOverride(ok, "s1", "2.00").body).toEqual({ studentId: "s1", marks: "1.5", remarks: "rechecked", reason: "Recheck" })
    // An empty remark is sent as empty, so the saved remark is cleared rather than kept.
    expect(validateOverride({ ...ok, remarks: " " }, "s1", "2.00").body).toEqual({ studentId: "s1", marks: "1.5", remarks: "", reason: "Recheck" })
  })
  test("the reason is always required and limited", () => {
    expect(validateOverride({ ...ok, reason: " " }, "s1", "2.00").errors?.reason).toBeDefined()
    expect(validateOverride({ ...ok, reason: "x".repeat(301) }, "s1", "2.00").errors?.reason).toBeDefined()
    expect(validateOverride({ ...ok, reason: "x".repeat(300) }, "s1", "2.00").errors).toBeNull()
  })
  test("marks are within 0 and the total", () => {
    for (const bad of ["", "x", "-1", "2.01", "1.234"]) expect(validateOverride({ ...ok, marks: bad }, "s1", "2.00").errors?.marks).toBeDefined()
    for (const good of ["0", "2", "2.00", "1.99"]) expect(validateOverride({ ...ok, marks: good }, "s1", "2.00").errors).toBeNull()
  })
  test("remarks are limited", () => {
    expect(validateOverride({ ...ok, remarks: "x".repeat(301) }, "s1", "2.00").errors?.remarks).toBeDefined()
    expect(validateOverride({ ...ok, remarks: "x".repeat(300) }, "s1", "2.00").errors).toBeNull()
  })
  test("every wrong field is named at once", () => {
    expect(Object.keys(validateOverride({ marks: "", remarks: "x".repeat(301), reason: "" }, "s1", "2").errors ?? {}).sort()).toEqual(["marks", "reason", "remarks"])
  })
})
