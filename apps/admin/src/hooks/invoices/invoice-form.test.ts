import { describe, expect, test } from "bun:test"

import { draftCents, emptyAdjustDraft, isReduction, reducibleItems, remainingCents, signedCents, validateAdjust } from "./invoice-form"
import type { AdjustDraft } from "./invoice-form"
import type { InvoiceItem } from "./types"

const item = (over: Partial<InvoiceItem>): InvoiceItem => ({
  id: "fee",
  invoiceId: "inv",
  kind: "package_fee",
  description: "Term 1",
  amount: "1000.00",
  appliesToItemId: null,
  cancelledAt: null,
  periodStart: null,
  periodEnd: null,
  courseName: null,
  createdAt: "2026-12-01T00:00:00Z",
  ...over,
})
const items = [item({})]
const draft = (over: Partial<AdjustDraft> = {}): AdjustDraft => ({ ...emptyAdjustDraft, amount: "100", description: "Late fee", reason: "Paid late", ...over })

describe("signedCents", () => {
  test("reads money text with up to two decimals, signed", () => {
    expect([signedCents("100"), signedCents("100.5"), signedCents("-250.25"), signedCents(" 7 "), signedCents("0")]).toEqual([10000, 10050, -25025, 700, 0])
  })
  test("refuses anything else", () => {
    for (const bad of ["", "abc", "1e3", "1.234", "+5", "--5", "12345678901", "1,000", "."]) expect(signedCents(bad)).toBeNull()
  })
  test("minus zero is zero, not negative", () => {
    expect(Object.is(signedCents("-0"), 0) || signedCents("-0") === 0).toBe(true)
  })
})

describe("what a draft sends", () => {
  test("a discount typed positive is sent negative; an adjustment is sent as typed", () => {
    expect(draftCents({ kind: "discount", amount: "50" })).toBe(-5000)
    expect(draftCents({ kind: "adjustment", amount: "50" })).toBe(5000)
    expect(draftCents({ kind: "adjustment", amount: "-50" })).toBe(-5000)
    expect(draftCents({ kind: "adjustment", amount: "x" })).toBeNull()
  })
  test("only a negative line is a reduction", () => {
    expect(isReduction({ kind: "discount", amount: "50" })).toBe(true)
    expect(isReduction({ kind: "adjustment", amount: "-1" })).toBe(true)
    expect(isReduction({ kind: "adjustment", amount: "1" })).toBe(false)
    expect(isReduction({ kind: "adjustment", amount: "" })).toBe(false)
  })
})

describe("reducibleItems", () => {
  test("positive charges still on the invoice, of the kinds a reduction applies to", () => {
    const all = [
      item({ id: "a" }),
      item({ id: "b", kind: "content" }),
      item({ id: "c", kind: "recurring_fee" }),
      item({ id: "d", kind: "adjustment" }),
      item({ id: "gone", cancelledAt: "2026-12-02T00:00:00Z" }),
      item({ id: "disc", kind: "discount", amount: "-10.00" }),
      item({ id: "neg", kind: "adjustment", amount: "-5.00" }),
      item({ id: "zero", amount: "0.00" }),
      item({ id: "odd", kind: "discount", amount: "10.00" }),
    ]
    expect(reducibleItems(all).map((i) => i.id)).toEqual(["a", "b", "c", "d"])
  })
})

describe("validateAdjust", () => {
  test("a positive adjustment names no charge", () => {
    const r = validateAdjust(draft({ appliesToItemId: "fee" }), items)
    expect(r.errors).toBeNull()
    expect(r.body).toEqual({ kind: "adjustment", amount: "100.00", description: "Late fee", reason: "Paid late" })
  })

  test("a discount is sent negative against its charge, with text trimmed", () => {
    const r = validateAdjust(draft({ kind: "discount", amount: "50.5", appliesToItemId: "fee", description: "  Sibling  ", reason: "  Promo  " }), items)
    expect(r.body).toEqual({ kind: "discount", amount: "-50.50", appliesToItemId: "fee", description: "Sibling", reason: "Promo" })
  })

  test("a negative adjustment is a reduction too and needs its charge", () => {
    expect(validateAdjust(draft({ amount: "-20" }), items).errors?.appliesToItemId).toBeDefined()
    expect(validateAdjust(draft({ amount: "-20", appliesToItemId: "fee" }), items).body?.amount).toBe("-20.00")
  })

  test("a discount needs its charge, and one that is not reducible does not count", () => {
    expect(validateAdjust(draft({ kind: "discount" }), items).errors?.appliesToItemId).toBeDefined()
    expect(validateAdjust(draft({ kind: "discount", appliesToItemId: "other" }), items).errors?.appliesToItemId).toBeDefined()
  })

  test("a reduction cannot be more than its charge; the whole charge is allowed", () => {
    expect(validateAdjust(draft({ kind: "discount", amount: "1000.01", appliesToItemId: "fee" }), items).errors?.amount).toBeDefined()
    expect(validateAdjust(draft({ kind: "discount", amount: "1000", appliesToItemId: "fee" }), items).body?.amount).toBe("-1000.00")
  })

  test("zero, a bad amount and a signed discount are refused", () => {
    expect(validateAdjust(draft({ amount: "0" }), items).errors?.amount).toContain("zero")
    expect(validateAdjust(draft({ amount: "0.00" }), items).errors?.amount).toContain("zero")
    expect(validateAdjust(draft({ amount: "1e3" }), items).errors?.amount).toBeDefined()
    expect(validateAdjust(draft({ kind: "discount", amount: "-50", appliesToItemId: "fee" }), items).errors?.amount).toContain("positive")
  })

  test("the description is 1 to 200 characters after trimming", () => {
    expect(validateAdjust(draft({ description: "   " }), items).errors?.description).toBeDefined()
    expect(validateAdjust(draft({ description: "x".repeat(201) }), items).errors?.description).toBeDefined()
    expect(validateAdjust(draft({ description: "x".repeat(200) }), items).errors).toBeNull()
  })

  test("the reason is 3 to 500 characters after trimming", () => {
    expect(validateAdjust(draft({ reason: " ab " }), items).errors?.reason).toBeDefined()
    expect(validateAdjust(draft({ reason: "x".repeat(501) }), items).errors?.reason).toBeDefined()
    expect(validateAdjust(draft({ reason: "abc" }), items).errors).toBeNull()
    expect(validateAdjust(draft({ reason: "x".repeat(500) }), items).errors).toBeNull()
  })

  test("every wrong field is named at once", () => {
    const r = validateAdjust(draft({ kind: "discount", amount: "", description: "", reason: "" }), items)
    expect(Object.keys(r.errors ?? {}).sort()).toEqual(["amount", "description", "reason"])
  })
})

describe("what a reduction can still take", () => {
  const fee = item({ id: "fee", amount: "1000.00" })
  const earlier = item({ id: "d1", kind: "discount", amount: "-300.00", appliesToItemId: "fee" })
  const gone = item({ id: "d2", kind: "discount", amount: "-200.00", appliesToItemId: "fee", cancelledAt: "2026-12-02T00:00:00Z" })

  test("the charge less what was already taken off it, ignoring cancelled lines", () => {
    expect(remainingCents(fee, [fee])).toBe(100000)
    expect(remainingCents(fee, [fee, earlier])).toBe(70000)
    expect(remainingCents(fee, [fee, earlier, gone])).toBe(70000)
  })

  test("a draft is checked against that, not the original amount", () => {
    const all = [fee, earlier]
    const over = validateAdjust(draft({ kind: "discount", amount: "700.01", appliesToItemId: "fee" }), all)
    expect(over.body).toBeNull()
    expect(over.errors?.amount).toContain("700.00")
    expect(validateAdjust(draft({ kind: "discount", amount: "700", appliesToItemId: "fee" }), all).errors).toBeNull()
  })
})
