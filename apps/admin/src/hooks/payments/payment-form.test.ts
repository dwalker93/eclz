import { describe, expect, test } from "bun:test"

import { REASON_MAX, REFERENCE_MAX, allocationCheck, buildCashBody, cashDoneMessage, cashOperation, cashSignature, leavesCashUnresolved, resumeCash, draftFromSplit, fromCents, isFinalRefusal, toCents, validateCash, validateReason } from "./payment-form"
import type { CashPaymentInput, OpenItem } from "./types"

const item = (itemId: string, outstanding: string): OpenItem => ({ invoiceId: "inv", itemId, kind: "package_fee", description: null, outstanding })
const items = [item("a", "1700.00"), item("b", "1000.00"), item("c", "250.50")]

describe("validateReason", () => {
  test("is trimmed and needs three characters", () => {
    expect(validateReason("  Wrong account  ")).toEqual({ value: "Wrong account", error: null })
    expect(validateReason("ab").error).not.toBeNull()
    expect(validateReason("  ab ").error).not.toBeNull()
    expect(validateReason("abc").error).toBeNull()
  })
  test("is capped at 500 characters", () => {
    expect(REASON_MAX).toBe(500)
    expect(validateReason("x".repeat(500)).error).toBeNull()
    expect(validateReason("x".repeat(501)).error).not.toBeNull()
    expect(validateReason("x".repeat(REASON_MAX)).error).toBeNull()
    expect(validateReason("x".repeat(REASON_MAX + 1)).error).not.toBeNull()
    expect(validateReason(` ${"x".repeat(REASON_MAX)} `).error).toBeNull()
  })
})

describe("money", () => {
  test("toCents reads digits with at most two decimals", () => {
    expect([toCents("0"), toCents("500"), toCents("500.5"), toCents("500.50"), toCents(" 12.05 "), toCents("0.01")]).toEqual([0, 50000, 50050, 50050, 1205, 1])
    for (const bad of ["", "abc", "-5", "5.", ".5", "5.555", "1e3", "1,000", "12345678901"]) expect(toCents(bad)).toBeNull()
  })
  test("fromCents writes two decimals", () => {
    expect([fromCents(0), fromCents(5), fromCents(1205), fromCents(50000), fromCents(-150)]).toEqual(["0.00", "0.05", "12.05", "500.00", "-1.50"])
  })
})

describe("draftFromSplit", () => {
  test("fills the items the split touches and leaves the rest empty", () => {
    const draft = draftFromSplit(items, { allocations: [{ invoiceId: "inv", invoiceItemId: "b", amount: "400.00" }], unallocated: "0.00" })
    expect(draft).toEqual({ a: "", b: "400.00", c: "" })
  })
  test("no split means every box empty", () => {
    expect(draftFromSplit(items, null)).toEqual({ a: "", b: "", c: "" })
  })
})

describe("allocationCheck", () => {
  const check = (paymentAmount: string, draft: Record<string, string>) => allocationCheck({ paymentAmount, items, draft })

  test("lines that add up to the payment, each within its item, can be sent", () => {
    const r = check("1000.00", { a: "600", b: "400.00", c: "" })
    expect(r.canSubmit).toBe(true)
    expect(r.lines).toEqual([{ invoiceItemId: "a", amount: "600.00" }, { invoiceItemId: "b", amount: "400.00" }])
    expect([r.allocatedCents, r.remainingCents, r.error]).toEqual([100000, 0, null])
  })
  test("the whole of an item's balance is allowed; one cent more is not", () => {
    expect(check("250.50", { c: "250.50" }).canSubmit).toBe(true)
    const r = check("250.51", { c: "250.51" })
    expect(r.canSubmit).toBe(false)
    expect(r.rowErrors.c).toContain("250.50")
  })
  test("less than the payment is unallocated, and says by how much", () => {
    const r = check("1000.00", { a: "600" })
    expect([r.canSubmit, r.remainingCents]).toEqual([false, 40000])
    expect(r.error).toContain("400.00")
  })
  test("more than the payment says by how much", () => {
    const r = check("500.00", { a: "600" })
    expect([r.canSubmit, r.remainingCents]).toEqual([false, -10000])
    expect(r.error).toContain("100.00")
  })
  test("a malformed box is marked and stops the send", () => {
    const r = check("500.00", { a: "5x0", b: "500" })
    expect(r.rowErrors.a).toBeDefined()
    expect(r.canSubmit).toBe(false)
    expect(r.error).toContain("marked")
  })
  test("empty and zero boxes are not lines", () => {
    const r = check("500.00", { a: "0", b: "500", c: "0.00" })
    expect(r.lines).toEqual([{ invoiceItemId: "b", amount: "500.00" }])
    expect(r.canSubmit).toBe(true)
  })
  test("nothing allocated cannot be sent", () => {
    const r = check("500.00", {})
    expect([r.canSubmit, r.lines.length]).toEqual([false, 0])
    expect(r.error).toContain("at least one item")
  })
  test("a payment amount that is not money cannot be allocated", () => {
    expect(check("abc", { a: "5" }).canSubmit).toBe(false)
    expect(check("abc", { a: "5" }).error).toContain("not a valid amount")
    expect(check("0.00", { a: "5" }).canSubmit).toBe(false)
    expect(check("0.00", { a: "5" }).error).toContain("not a valid amount")
  })
  test("amounts that are exact in cents do not drift (0.10 + 0.20 is 0.30)", () => {
    expect(allocationCheck({ paymentAmount: "0.30", items: [item("x", "0.10"), item("y", "0.20")], draft: { x: "0.10", y: "0.20" } }).canSubmit).toBe(true)
  })
})

describe("validateCash", () => {
  const ok = { studentId: "s", branchId: "b", amount: "5000", paidOn: "", referenceNo: "" }
  test("a complete entry has no errors", () => {
    expect(validateCash(ok, "2026-12-14")).toEqual({})
    expect(validateCash({ ...ok, paidOn: "2026-12-14" }, "2026-12-14")).toEqual({})
  })
  test("needs a student and a branch", () => {
    expect(validateCash({ ...ok, studentId: "" }, "2026-12-14").student).toBeDefined()
    expect(validateCash({ ...ok, branchId: "" }, "2026-12-14").student).toBeDefined()
  })
  test("needs a positive amount", () => {
    expect(validateCash({ ...ok, amount: "" }, "2026-12-14").amount).toBeDefined()
    expect(validateCash({ ...ok, amount: "0" }, "2026-12-14").amount).toBeDefined()
    expect(validateCash({ ...ok, amount: "1.005" }, "2026-12-14").amount).toBeDefined()
  })
  test("the day must be real and not after today", () => {
    expect(validateCash({ ...ok, paidOn: "2026-12-15" }, "2026-12-14").paidOn).toBeDefined()
    expect(validateCash({ ...ok, paidOn: "2026-02-30" }, "2026-12-14").paidOn).toBeDefined()
    expect(validateCash({ ...ok, paidOn: "14/12/2026" }, "2026-12-14").paidOn).toBeDefined()
    expect(validateCash({ ...ok, paidOn: "2026-12-13" }, "2026-12-14").paidOn).toBeUndefined()
  })
  test("the reference is capped", () => {
    expect(validateCash({ ...ok, referenceNo: "r".repeat(REFERENCE_MAX) }, "2026-12-14").referenceNo).toBeUndefined()
    expect(validateCash({ ...ok, referenceNo: "r".repeat(REFERENCE_MAX + 1) }, "2026-12-14").referenceNo).toBeDefined()
  })
})

describe("buildCashBody", () => {
  const lines = [{ invoiceItemId: "a", amount: "5000.00" }]
  test("writes the amount exactly and leaves out empty optional fields", () => {
    expect(buildCashBody({ studentId: "s", branchId: "b", amount: "5000", paidOn: "", referenceNo: "  " }, lines)).toEqual({ studentId: "s", branchId: "b", amount: "5000.00", allocations: lines })
  })
  test("sends the day and the trimmed reference when given", () => {
    expect(buildCashBody({ studentId: "s", branchId: "b", amount: "5000.5", paidOn: " 2026-12-13 ", referenceNo: " R-1 " }, lines)).toEqual({
      studentId: "s",
      branchId: "b",
      amount: "5000.50",
      paidOn: "2026-12-13",
      referenceNo: "R-1",
      allocations: lines,
    })
  })
})

describe("cashOperation", () => {
  const body = (over: Partial<CashPaymentInput> = {}): CashPaymentInput => ({
    studentId: "s1",
    branchId: "b1",
    amount: "500.00",
    allocations: [{ invoiceItemId: "i1", amount: "500.00" }],
    ...over,
  })
  let n = 0
  const fresh = () => `op-${++n}`

  test("the first attempt gets a new id", () => {
    expect(cashOperation(null, body(), fresh).id).toMatch(/^op-/)
  })
  test("a retry of the same entry keeps its id", () => {
    const first = cashOperation(null, body(), fresh)
    expect(cashOperation(first, body(), fresh)).toEqual(first)
  })
  test("any change to the entry is a new collection with a new id", () => {
    const first = cashOperation(null, body(), fresh)
    const changes: Partial<CashPaymentInput>[] = [
      { studentId: "s2" },
      { branchId: "b2" },
      { amount: "400.00" },
      { paidOn: "2026-12-01" },
      { referenceNo: "R-1" },
      { allocations: [{ invoiceItemId: "i2", amount: "500.00" }] },
      { allocations: [{ invoiceItemId: "i1", amount: "400.00" }] },
    ]
    for (const change of changes) {
      const next = cashOperation(first, body(change), fresh)
      expect(next.id).not.toBe(first.id)
      expect(next.key).not.toBe(first.key)
    }
  })
  test("an absent optional field and an empty one are the same entry", () => {
    const first = cashOperation(null, body(), fresh)
    expect(cashOperation(first, body({ paidOn: undefined, referenceNo: undefined }), fresh)).toEqual(first)
  })
})

describe("isFinalRefusal", () => {
  test("4xx answers are final; the network and 5xx may pass", () => {
    for (const s of [400, 403, 404, 409, 429, 499]) expect(isFinalRefusal(s)).toBe(true)
    for (const s of [0, 200, 399, 500, 502, 503]) expect(isFinalRefusal(s)).toBe(false)
  })
})

describe("a cash entry whose answer never came", () => {
  const form = { studentId: "s1", branchId: "b1", amount: "400", paidOn: "", referenceNo: "" }
  const sent = { signature: cashSignature(form, null), id: "op-1", body: { studentId: "s1", branchId: "b1", amount: "400.00", allocations: [{ invoiceItemId: "i1", amount: "400.00" }] } as never }

  test("the same draft sends the earlier request as it was; an edited one is a new entry", () => {
    expect(resumeCash(sent, cashSignature(form, null))).toBe(sent)
    expect(resumeCash(sent, cashSignature({ ...form, amount: "300" }, null))).toBeNull()
    expect(resumeCash(sent, cashSignature(form, { i1: "100" }))).toBeNull()
    expect(resumeCash(null, cashSignature(form, null))).toBeNull()
  })

  test("only a missing answer or a server fault leaves it open; a refusal closes it", () => {
    expect(leavesCashUnresolved(null)).toBe(true)
    expect(leavesCashUnresolved(0)).toBe(true)
    expect(leavesCashUnresolved(500)).toBe(true)
    expect(leavesCashUnresolved(503)).toBe(true)
    for (const s of [400, 403, 404, 409, 422]) expect(leavesCashUnresolved(s)).toBe(false)
  })

  test("a retry answered with a voided payment is not announced as a fresh receipt", () => {
    expect(cashDoneMessage({ receiptNo: "R-1", status: "verified" })).toBe("Cash recorded and verified. Receipt R-1 issued.")
    expect(cashDoneMessage({ receiptNo: "R-1" })).toBe("Cash recorded and verified. Receipt R-1 issued.")
    const m = cashDoneMessage({ receiptNo: "R-1", status: "voided" })
    expect(m).toContain("voided")
    expect(m).toContain("Nothing new was charged")
    expect(m).not.toContain("recorded and verified")
    expect(m).toContain("has since been voided.")
    expect(cashDoneMessage({ receiptNo: "R-2", status: "pending_verification" })).toContain("has since been pending verification.")
  })
})
