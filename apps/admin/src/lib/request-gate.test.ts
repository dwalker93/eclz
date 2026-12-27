import { describe, expect, test } from "bun:test"

import { createRequestGate } from "./request-gate"

describe("request gate", () => {
  test("a second press while one is pending starts nothing", () => {
    const gate = createRequestGate()
    const first = gate.begin("a")!
    expect(gate.begin("a")).toBeNull()
    expect(gate.begin("b")).not.toBeNull()
    expect(gate.take("a", first)).toBe(true)
    expect(gate.take("a", first)).toBe(false)
    expect(gate.begin("a")).not.toBeNull()
  })

  test("an answer that comes after a cancel or a clear is ignored, also when a newer request is pending", () => {
    const gate = createRequestGate()
    const old = gate.begin("a")!
    gate.cancel("a")
    expect(gate.take("a", old)).toBe(false)
    const before = gate.begin("a")!
    gate.clear()
    const after = gate.begin("a")!
    expect(gate.take("a", before)).toBe(false)
    expect(gate.take("a", after)).toBe(true)
  })
})
