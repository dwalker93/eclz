import { describe, expect, test } from "bun:test"

import {
  ALL,
  PAYMENT_PAGE_SIZE,
  bankText,
  branchFilterOptions,
  clampPage,
  dateRangeError,
  formatInstant,
  formatMoney,
  hasActiveFilters,
  newerPayment,
  itemText,
  methodFilterOptions,
  nextTab,
  pageCount,
  paymentListQuery,
  paymentTabs,
  shownRange,
  tabCount,
  tabLabel,
} from "./payment-view"
import type { PaymentListParams } from "./types"

const params = (over: Partial<PaymentListParams> = {}): PaymentListParams => ({ page: 0, tab: "pending_verification", search: "", branchId: ALL, methodId: ALL, from: "", to: "", ...over })

describe("paymentListQuery", () => {
  test("asks for the tab's status and one page", () => {
    const qs = paymentListQuery(params({ tab: "verified", page: 2 }))
    expect(qs.get("status")).toBe("verified")
    expect(qs.get("limit")).toBe(String(PAYMENT_PAGE_SIZE))
    expect(qs.get("offset")).toBe(String(2 * PAYMENT_PAGE_SIZE))
  })

  test("leaves out a filter that is all or empty", () => {
    const qs = paymentListQuery(params())
    expect([...qs.keys()].sort()).toEqual(["limit", "offset", "status"])
  })

  test("sends the search trimmed and capped at 100 characters", () => {
    expect(paymentListQuery(params({ search: "  perera  " })).get("q")).toBe("perera")
    expect(paymentListQuery(params({ search: "x".repeat(150) })).get("q")).toBe("x".repeat(100))
    expect(paymentListQuery(params({ search: "   " })).has("q")).toBe(false)
  })

  test("sends the branch, the method and a whole day for each end of the range", () => {
    const qs = paymentListQuery(params({ branchId: "b1", methodId: "m1", from: "2026-12-01", to: "2026-12-11" }))
    expect([qs.get("branchId"), qs.get("methodId"), qs.get("submittedFrom"), qs.get("submittedTo")]).toEqual(["b1", "m1", "2026-12-01", "2026-12-11"])
  })

  test("never sends half a day", () => {
    const qs = paymentListQuery(params({ from: "2026-12", to: "11/12/2026" }))
    expect(qs.has("submittedFrom")).toBe(false)
    expect(qs.has("submittedTo")).toBe(false)
  })

  test("a negative page asks for the first", () => {
    expect(paymentListQuery(params({ page: -3 })).get("offset")).toBe("0")
  })
})

describe("filters and range", () => {
  test("the tab is not a filter", () => {
    expect(hasActiveFilters(params({ tab: "voided" }))).toBe(false)
  })
  test("a search, a branch, a method or either day is", () => {
    expect(hasActiveFilters(params({ search: " a " }))).toBe(true)
    expect(hasActiveFilters(params({ search: "   " }))).toBe(false)
    expect(hasActiveFilters(params({ branchId: "b" }))).toBe(true)
    expect(hasActiveFilters(params({ methodId: "m" }))).toBe(true)
    expect(hasActiveFilters(params({ from: "2026-12-01" }))).toBe(true)
    expect(hasActiveFilters(params({ to: "2026-12-01" }))).toBe(true)
  })
  test("a range that starts after it ends is called out; the same day is fine", () => {
    expect(dateRangeError("2026-12-11", "2026-12-01")).not.toBeNull()
    expect(dateRangeError("2026-12-11", "2026-12-11")).toBeNull()
    expect(dateRangeError("2026-12-11", "")).toBeNull()
    expect(dateRangeError("", "2026-12-01")).toBeNull()
  })
  test("filter options start with all", () => {
    expect(branchFilterOptions([{ id: "b1", name: "Main" }])).toEqual([{ value: ALL, label: "All branches" }, { value: "b1", label: "Main" }])
    expect(methodFilterOptions(undefined)).toEqual([{ value: ALL, label: "All methods" }])
  })
})

describe("paging and tabs", () => {
  test("pageCount is at least one", () => {
    expect([pageCount(0), pageCount(1), pageCount(20), pageCount(21)]).toEqual([1, 1, 1, 2])
  })
  test("clampPage falls back to the last page, never below the first", () => {
    expect([clampPage(5, 45), clampPage(1, 45), clampPage(-1, 45), clampPage(3, 0)]).toEqual([2, 1, 0, 0])
  })
  test("shownRange is 1-based and null with no rows", () => {
    expect(shownRange(1, 20, 53)).toEqual({ from: 21, to: 40, total: 53 })
    expect(shownRange(2, 13, 53)).toEqual({ from: 41, to: 53, total: 53 })
    expect(shownRange(0, 0, 0)).toBeNull()
    expect(shownRange(0, 0, 5)).toBeNull()
  })
  test("arrow keys move between tabs and wrap", () => {
    expect(nextTab("pending_verification", "ArrowRight")).toBe("verified")
    expect(nextTab("pending_verification", "ArrowLeft")).toBe("voided")
    expect(nextTab("voided", "ArrowRight")).toBe("pending_verification")
    expect(nextTab("verified", "Enter")).toBeNull()
  })
  test("tab labels and counts", () => {
    expect(paymentTabs.map(tabLabel)).toEqual(["Pending", "Verified", "Rejected", "Voided"])
    const counts = { pending_verification: 4, verified: 3, rejected: 2, voided: 1 }
    expect(paymentTabs.map((t) => tabCount(counts, t))).toEqual([4, 3, 2, 1])
    expect(tabCount(undefined, "verified")).toBeNull()
  })
})

describe("wording", () => {
  test("money has thousands separators and two decimals", () => {
    expect(formatMoney("1000")).toBe("LKR 1,000.00")
    expect(formatMoney("12.5")).toBe("LKR 12.50")
    expect(formatMoney("1234567.89")).toBe("LKR 1,234,567.89")
    expect(formatMoney("abc")).toBe("abc")
  })
  test("an instant is read in the organization's zone", () => {
    // 19:00 UTC on 10 December is 00:30 on 11 December in Colombo.
    expect(formatInstant("2026-12-10T19:00:00Z", "Asia/Colombo")).toBe("11 Dec 2026, 00:30")
    expect(formatInstant("2026-12-10T19:00:00Z", "UTC")).toBe("10 Dec 2026, 19:00")
    expect(formatInstant(null, "UTC")).toBe("—")
    expect(formatInstant("not a date", "UTC")).toBe("—")
    expect(formatInstant("2026-12-10T19:00:00Z", "Not/AZone")).toBe("—")
  })
  test("a bank account shows the bank and the last four digits", () => {
    expect(bankText({ bankName: "BOC", bankAccountEnd: "7890" })).toBe("BOC ····7890")
    expect(bankText({ bankName: "BOC", bankAccountEnd: null })).toBe("BOC")
    expect(bankText({ bankName: null, bankAccountEnd: null })).toBe("—")
  })
  test("an item is its description, or its kind in words", () => {
    expect(itemText({ description: " Books ", kind: "package_fee" })).toBe("Books")
    expect(itemText({ description: null, kind: "package_fee" })).toBe("package fee")
    expect(itemText({ description: "  ", kind: "content_purchase" })).toBe("content purchase")
  })
})

describe("newerPayment", () => {
  const at = (status: string, id = "p1") => ({ id, status }) as never
  const pick = (row: unknown, detail: unknown) => newerPayment(row as never, detail as never)

  test("a kept detail that is behind the row gives way to the row", () => {
    const row = at("verified")
    expect(pick(row, at("pending_verification"))).toBe(row)
    const voided = at("voided")
    expect(pick(voided, at("verified"))).toBe(voided)
  })

  test("a detail further along than the row wins, so a failed refresh does not bring back the old standing", () => {
    const detail = at("voided")
    expect(pick(at("verified"), detail)).toBe(detail)
    const rejected = at("rejected")
    expect(pick(at("pending_verification"), rejected)).toBe(rejected)
  })

  test("on a tie the detail is used; with none, or one of another payment, the row", () => {
    const detail = at("verified")
    expect(pick(at("verified"), detail)).toBe(detail)
    const row = at("pending_verification")
    expect(pick(row, undefined)).toBe(row)
    expect(pick(row, at("voided", "p2"))).toBe(row)
  })
})
