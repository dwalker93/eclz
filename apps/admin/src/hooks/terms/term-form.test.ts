import { describe, expect, test } from "bun:test"

import { parseTermForm, termFormFrom } from "./term-form"
import type { TermRow } from "./types"

const row: TermRow = { id: "t1", name: "Term 1", startsOn: "2027-01-01", endsOn: "2027-03-31", isCurrent: false, phase: "upcoming", courseCount: 0, datesLocked: false }
const blank = termFormFrom()

describe("a new term", () => {
  test("sends everything, with the name tidied", () => {
    const r = parseTermForm({ ...blank, name: "  Term   2 ", startsOn: "2027-04-01", endsOn: "2027-06-30", isCurrent: true })
    expect(r).toEqual({ ok: true, input: { name: "Term 2", startsOn: "2027-04-01", endsOn: "2027-06-30", isCurrent: true } })
  })
  test("asks for the name and both dates", () => {
    const r = parseTermForm(blank)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["endsOn", "name", "startsOn"])
  })
  test("refuses an unreal date, a backwards range and a long name", () => {
    const bad = (o: object) => parseTermForm({ ...blank, name: "T", startsOn: "2027-01-01", endsOn: "2027-02-01", ...o })
    expect(bad({ startsOn: "2027-02-30" }).ok).toBe(false)
    expect(bad({ endsOn: "2026-12-31" }).ok).toBe(false)
    expect(bad({ name: "x".repeat(121) }).ok).toBe(false)
    expect(bad({ endsOn: "2027-01-01" }).ok).toBe(true) // a one-day term
  })
})

describe("editing a term", () => {
  test("sends only what changed, and nothing when nothing did", () => {
    expect(parseTermForm(termFormFrom(row), row)).toEqual({ ok: true, input: {} })
    expect(parseTermForm({ ...termFormFrom(row), name: " Term 1 " }, row)).toEqual({ ok: true, input: {} })
    expect(parseTermForm({ ...termFormFrom(row), name: "Renamed", isCurrent: true }, row)).toEqual({ ok: true, input: { name: "Renamed", isCurrent: true } })
    expect(parseTermForm({ ...termFormFrom(row), endsOn: "2027-04-30" }, row)).toEqual({ ok: true, input: { endsOn: "2027-04-30" } })
  })
  test("locked dates are neither checked nor sent", () => {
    const locked = { ...row, datesLocked: true }
    const r = parseTermForm({ ...termFormFrom(locked), startsOn: "", endsOn: "garbage", name: "New name" }, locked)
    expect(r).toEqual({ ok: true, input: { name: "New name" } })
  })
})
