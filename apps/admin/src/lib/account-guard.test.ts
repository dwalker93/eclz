import { describe, expect, test } from "bun:test"

import { createSerialRunner, judgeAccount, settleAccount, type IdentityState } from "./account-guard"
import { requestHeaders } from "./api-client"

describe("judgeAccount", () => {
  test("the first answer is remembered, whoever it is", () => {
    expect(judgeAccount(null, { kind: "user", userId: "u1" })).toBe("remember")
  })
  test("the same account keeps the cache", () => {
    expect(judgeAccount("u1", { kind: "user", userId: "u1" })).toBe("keep")
  })
  test("another account, or no session any more, restarts the tab", () => {
    expect(judgeAccount("u1", { kind: "user", userId: "u2" })).toBe("restart")
    expect(judgeAccount("u1", { kind: "signed-out" })).toBe("restart")
  })
  test("a check that could not be made changes nothing", () => {
    expect(judgeAccount("u1", { kind: "unknown" })).toBe("keep")
    expect(judgeAccount(null, { kind: "unknown" })).toBe("keep")
  })
  test("before anything is known, a signed-out answer does not restart (the sign-in redirect handles it)", () => {
    expect(judgeAccount(null, { kind: "signed-out" })).toBe("keep")
  })
  test("a first answer after a failed check is not trusted: the cache may belong to someone else", () => {
    expect(judgeAccount(null, { kind: "user", userId: "u2" }, true)).toBe("restart")
  })
  test("once an account is known, an earlier failed check no longer matters", () => {
    expect(judgeAccount("u1", { kind: "user", userId: "u1" }, true)).toBe("keep")
  })
})

describe("settleAccount", () => {
  const fresh = (): IdentityState => ({ known: null, sawUnknown: false })
  test("the first good answer is remembered", () => {
    const s = fresh()
    expect(settleAccount(s, { kind: "user", userId: "u1" })).toBe("remember")
    expect(s).toEqual({ known: "u1", sawUnknown: false })
  })
  test("a failed first check, then an answer: the tab restarts and nothing is remembered", () => {
    const s = fresh()
    expect(settleAccount(s, { kind: "unknown" })).toBe("keep")
    expect(s.sawUnknown).toBe(true)
    expect(settleAccount(s, { kind: "user", userId: "u2" })).toBe("restart")
    expect(s.known).toBeNull()
  })
  test("a failure after the account is known leaves the flag alone", () => {
    const s = fresh()
    settleAccount(s, { kind: "user", userId: "u1" })
    expect(settleAccount(s, { kind: "unknown" })).toBe("keep")
    expect(s.sawUnknown).toBe(false)
    expect(settleAccount(s, { kind: "user", userId: "u1" })).toBe("keep")
  })
  test("a different account after the first restarts and keeps the first as known", () => {
    const s = fresh()
    settleAccount(s, { kind: "user", userId: "u1" })
    expect(settleAccount(s, { kind: "user", userId: "u2" })).toBe("restart")
    expect(s.known).toBe("u1")
  })
})

describe("createSerialRunner", () => {
  function gate() {
    let open!: () => void
    const wait = new Promise<void>((r) => (open = r))
    return { wait, open }
  }
  test("a trigger while a run is pending makes one follow-up run, however many arrive", async () => {
    const g = gate()
    let runs = 0
    const r = createSerialRunner(async () => {
      runs += 1
      if (runs === 1) await g.wait
    })
    const first = r.trigger()
    await r.trigger()
    await r.trigger()
    await r.trigger()
    expect(runs).toBe(1)
    g.open()
    await first
    expect(runs).toBe(2)
  })
  test("with nothing arriving meanwhile there is no follow-up", async () => {
    let runs = 0
    const r = createSerialRunner(async () => void (runs += 1))
    await r.trigger()
    await r.trigger()
    expect(runs).toBe(2)
  })
  test("a run that throws still lets the next trigger run", async () => {
    let runs = 0
    const r = createSerialRunner(async () => {
      runs += 1
      if (runs === 1) throw new Error("boom")
    })
    await expect(r.trigger()).rejects.toThrow("boom")
    await r.trigger()
    expect(runs).toBe(2)
  })
  test("after dispose nothing runs, not even the queued follow-up", async () => {
    const g = gate()
    let runs = 0
    const r = createSerialRunner(async () => {
      runs += 1
      await g.wait
    })
    const first = r.trigger()
    await r.trigger()
    r.dispose()
    g.open()
    await first
    expect(runs).toBe(1)
    await r.trigger()
    expect(runs).toBe(1)
  })
})

describe("requestHeaders", () => {
  test("a write to the admin API carries the account the tab showed the draft to", () => {
    expect(requestHeaders("/admin/payments/cash", { method: "POST", body: {} }, "u1")).toEqual({ "content-type": "application/json", "x-account-id": "u1" })
    expect(requestHeaders("/admin/x/cancel", { method: "POST" }, "u1")).toEqual({ "x-account-id": "u1" })
  })
  test("reads, other paths and an unknown account send no account", () => {
    expect(requestHeaders("/admin/payments", {}, "u1")).toBeUndefined()
    expect(requestHeaders("/admin/payments", { method: "GET" }, "u1")).toBeUndefined()
    expect(requestHeaders("/auth/login", { method: "POST", body: {} }, "u1")).toEqual({ "content-type": "application/json" })
    expect(requestHeaders("/admin/payments/cash", { method: "POST", body: {} }, null)).toEqual({ "content-type": "application/json" })
  })
})
