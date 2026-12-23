import { describe, expect, test } from "bun:test"

import { confirmRun } from "./use-promotion-mutations"
import { isCalendarDay, parseItemDecision, parseSetup } from "./promotions-form"

describe("isCalendarDay", () => {
  test("real days only", () => {
    expect(isCalendarDay("2027-04-01")).toBe(true)
    expect(isCalendarDay("2028-02-29")).toBe(true)
    expect(isCalendarDay("2027-02-29")).toBe(false)
    expect(isCalendarDay("2027-04-31")).toBe(false)
    expect(isCalendarDay("2027-13-01")).toBe(false)
    expect(isCalendarDay("2027-4-1")).toBe(false)
    expect(isCalendarDay("soon")).toBe(false)
  })
})

describe("parseSetup", () => {
  test("a new run may leave the date empty (the server picks the first of next month)", () => {
    expect(parseSetup({ effectiveDate: "", note: "" }, { dateRequired: false })).toEqual({ ok: true, value: {} })
    expect(parseSetup({ effectiveDate: " 2027-04-01 ", note: "  Year   end " }, { dateRequired: false })).toEqual({ ok: true, value: { effectiveDate: "2027-04-01", note: "Year end" } })
  })
  test("a changed date is required and must be real; the note is at most 300", () => {
    expect(parseSetup({ effectiveDate: "", note: "" }, { dateRequired: true })).toEqual({ ok: false, errors: { effectiveDate: "Choose the effective date." } })
    expect(parseSetup({ effectiveDate: "2027-02-30", note: "" }, { dateRequired: false })).toEqual({ ok: false, errors: { effectiveDate: "Use a real date." } })
    expect(parseSetup({ effectiveDate: "", note: "x".repeat(301) }, { dateRequired: false })).toEqual({ ok: false, errors: { note: "At most 300 characters." } })
    expect(parseSetup({ effectiveDate: "", note: "x".repeat(300) }, { dateRequired: false }).ok).toBe(true)
  })
})

describe("parseItemDecision", () => {
  test("a move needs a class; the others send none", () => {
    expect(parseItemDecision({ decision: "move", toCourseId: null, note: "" })).toEqual({ ok: false, error: "Choose the class to move to." })
    expect(parseItemDecision({ decision: "move", toCourseId: "c1", note: " Shifted " })).toEqual({ ok: true, value: { decision: "move", toCourseId: "c1", note: "Shifted" } })
    expect(parseItemDecision({ decision: "skip", toCourseId: null, note: "  Two   words " })).toEqual({ ok: true, value: { decision: "skip", toCourseId: null, note: "Two words" } })
    expect(parseItemDecision({ decision: "stay", toCourseId: "c1", note: "" })).toEqual({ ok: true, value: { decision: "stay", toCourseId: null, note: null } })
    expect(parseItemDecision({ decision: "skip", toCourseId: null, note: "x".repeat(301) })).toEqual({ ok: false, error: "The note is at most 300 characters." })
  })
})

const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

const ask = { runId: "r", expectedRevision: 4 }

describe("confirmRun", () => {
  test("sends the revision that was reviewed, to the run's confirm route", async () => {
    let seen: [string, RequestInit] | null = null
    await confirmRun(ask, (async (url: string, init: RequestInit) => {
      seen = [url, init]
      return new Response(JSON.stringify({ status: "confirmed" }), { status: 200 })
    }) as unknown as typeof fetch)
    const [url, init] = seen!
    expect([url, init.method, init.body]).toEqual(["/api/v1/admin/promotion/runs/r/confirm", "POST", '{"expectedRevision":4}'])
    expect(init.headers).toMatchObject({ "content-type": "application/json" })
  })

  test("a confirmed run and a blocked one (409) are both results; other failures throw", async () => {
    const done = { status: "confirmed", runId: "r", studentsAdvanced: 2, moved: 1, stayed: 1, skipped: 0 }
    expect(await confirmRun(ask, reply(200, done))).toEqual(done as never)
    const blocked = { status: "blocked", runId: "r", flagged: [{ itemId: "i", studentId: "s", reason: "capacity_full", message: "Full" }] }
    expect(await confirmRun(ask, reply(409, blocked))).toEqual(blocked as never)
    await expect(confirmRun(ask, reply(409, { error: { code: "promotion_unresolved", message: "Decide each item." } }))).rejects.toMatchObject({ status: 409, code: "promotion_unresolved", message: "Decide each item." })
    await expect(confirmRun(ask, reply(403, { error: { code: "forbidden", message: "No." } }))).rejects.toMatchObject({ status: 403, code: "forbidden" })
    await expect(confirmRun(ask, reply(500, blocked))).rejects.toMatchObject({ status: 500 })
    await expect(confirmRun(ask, reply(409, { status: "blocked", runId: "r" }))).rejects.toMatchObject({ status: 409 })
    await expect(confirmRun(ask, reply(200, {}))).rejects.toMatchObject({ status: 200, code: "error" })
    await expect(confirmRun(ask, reply(500, null))).rejects.toMatchObject({ status: 500, code: "error" })
    await expect(confirmRun(ask, (async () => { throw new TypeError("offline") }) as unknown as typeof fetch)).rejects.toMatchObject({ status: 0, code: "network" })
  })
})
