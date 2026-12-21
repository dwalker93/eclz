import { describe, expect, test } from "bun:test"

import { MARK_BATCH, PartialSaveError, acceptedEntries, inBatches, sendInBatches } from "./mark-batches"
import type { MarkEntry, MarkResult } from "./types"

const entries = (n: number): MarkEntry[] => Array.from({ length: n }, (_, i) => ({ studentId: `s${i}`, status: "present" as const }))
const ok = (batch: MarkEntry[]): Promise<MarkResult> => Promise.resolve({ marked: batch.length, changed: batch.length, notifications: 1 })

describe("inBatches", () => {
  test("the server's limit is 500", () => expect(MARK_BATCH).toBe(500))
  test("splits in order into full batches and a remainder", () => {
    const b = inBatches([1, 2, 3, 4, 5], 2)
    expect(b).toEqual([[1, 2], [3, 4], [5]])
  })
  test("500 entries are one batch, 501 are two, none are none", () => {
    expect(inBatches(entries(500)).map((b) => b.length)).toEqual([500])
    expect(inBatches(entries(501)).map((b) => b.length)).toEqual([500, 1])
    expect(inBatches(entries(1200)).map((b) => b.length)).toEqual([500, 500, 200])
    expect(inBatches([])).toEqual([])
  })
})

describe("sendInBatches", () => {
  test("adds the answers up and sends the batches one after another, in order", async () => {
    const seen: string[][] = []
    let active = 0
    let overlap = false
    const r = await sendInBatches(
      entries(1200),
      async (batch) => {
        active += 1
        overlap ||= active > 1
        await Promise.resolve()
        seen.push([batch[0]!.studentId, String(batch.length)])
        active -= 1
        return ok(batch)
      },
      500
    )
    expect(seen).toEqual([["s0", "500"], ["s500", "500"], ["s1000", "200"]])
    expect(overlap).toBe(false)
    expect(r).toEqual({ marked: 1200, changed: 1200, notifications: 3 })
  })
  test("a failure of the first batch is the plain error: nothing was saved", async () => {
    const boom = new Error("nope")
    await expect(sendInBatches(entries(900), () => Promise.reject(boom), 500)).rejects.toBe(boom)
  })
  test("a later failure stops there and says how many were saved of how many", async () => {
    let calls = 0
    const send = (batch: MarkEntry[]) => (++calls === 3 ? Promise.reject(new Error("closed")) : ok(batch))
    const error = await sendInBatches(entries(1200), send, 500).catch((e) => e)
    expect(error).toBeInstanceOf(PartialSaveError)
    expect([error.saved, error.total, error.message, calls]).toEqual([1000, 1200, "closed", 3])
  })
  test("nothing to send sends nothing", async () => {
    let calls = 0
    const r = await sendInBatches([], (b) => (calls++, ok(b)))
    expect([calls, r]).toEqual([0, { marked: 0, changed: 0, notifications: 0 }])
  })
})

describe("the entries a save got in", () => {
  const five = [1, 2, 3, 4, 5]

  test("all of them after a success, none after a plain failure or a failure of another kind", () => {
    expect(acceptedEntries(five)).toEqual(five)
    expect(acceptedEntries(five, new Error("offline"))).toEqual([])
    expect(acceptedEntries(five, "nope")).toEqual([])
  })

  test("after a part-way stop, the ones before the batch that failed", () => {
    expect(acceptedEntries(five, new PartialSaveError(3, 5, new Error("x")))).toEqual([1, 2, 3])
    expect(acceptedEntries(five, new PartialSaveError(0, 5, new Error("x")))).toEqual([])
  })
})
