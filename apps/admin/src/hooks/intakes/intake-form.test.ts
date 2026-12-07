import { describe, expect, test } from "bun:test"

import { intakeFormFrom, parseIntakeForm } from "./intake-form"
import type { IntakeRow } from "./types"

const row: IntakeRow = {
  id: "i1",
  name: "Jan intake",
  startsOn: "2028-01-10",
  endsOn: "2028-03-31",
  capacity: 20,
  status: "open",
  program: { id: "p1", name: "Program", status: "active", branch: { id: "b1", name: "Main" } },
  enrolledCount: 4,
}
const fresh = { ...intakeFormFrom(null, "p1"), name: "June", startsOn: "2028-06-01" }

describe("a new intake", () => {
  test("a blank last day and capacity are open-ended and unlimited; the status defaults to open", () => {
    expect(parseIntakeForm(fresh)).toEqual({ ok: true, input: { courseId: "p1", name: "June", startsOn: "2028-06-01", endsOn: null, capacity: null, status: "open" } })
  })
  test("sends the typed values, with the name tidied", () => {
    const r = parseIntakeForm({ ...fresh, name: "  June   intake ", endsOn: "2028-08-31", capacity: " 40 ", status: "running" })
    expect(r).toEqual({ ok: true, input: { courseId: "p1", name: "June intake", startsOn: "2028-06-01", endsOn: "2028-08-31", capacity: 40, status: "running" } })
  })
  test("needs a program, a name and a start date", () => {
    const r = parseIntakeForm(intakeFormFrom(null, ""))
    expect(r.ok).toBe(false)
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["courseId", "name", "startsOn"])
  })
  test("refuses an unreal or backwards date and a capacity that is not a whole number from 1", () => {
    const bad = (o: object) => parseIntakeForm({ ...fresh, ...o }).ok
    expect(bad({ startsOn: "2028-02-30" })).toBe(false)
    expect(bad({ endsOn: "2028-05-31" })).toBe(false)
    expect(bad({ endsOn: "2028-06-01" })).toBe(true)
    for (const capacity of ["0", "-3", "1.5", "abc", "100001"]) expect(bad({ capacity })).toBe(false)
    expect(bad({ capacity: "100000" })).toBe(true)
  })
})

describe("editing an intake", () => {
  test("sends only what changed, and nothing when nothing did; the program is never sent", () => {
    expect(parseIntakeForm(intakeFormFrom(row), row)).toEqual({ ok: true, input: {} })
    expect(parseIntakeForm({ ...intakeFormFrom(row), name: "Renamed", status: "closed" }, row)).toEqual({ ok: true, input: { name: "Renamed", status: "closed" } })
    expect(parseIntakeForm({ ...intakeFormFrom(row), courseId: "other" }, row)).toEqual({ ok: true, input: {} })
  })
  test("clearing the last day or the capacity sends null", () => {
    expect(parseIntakeForm({ ...intakeFormFrom(row), endsOn: "", capacity: "" }, row)).toEqual({ ok: true, input: { endsOn: null, capacity: null } })
  })
  test("an open-ended unlimited intake edited without touching those sends nothing for them", () => {
    const open = { ...row, endsOn: null, capacity: null }
    expect(parseIntakeForm({ ...intakeFormFrom(open), name: "X" }, open)).toEqual({ ok: true, input: { name: "X" } })
  })
})
