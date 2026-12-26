import { describe, expect, test } from "bun:test"

import {
  accountView,
  checkText,
  emptyFilters,
  isFiltered,
  pageCount,
  printHref,
  printSource,
  rangeIsReversed,
  receiptListQuery,
  shownRange,
} from "./receipt-view"

describe("receipt list request", () => {
  test("sends only what narrows the list, and the page", () => {
    expect(receiptListQuery(emptyFilters)).toBe("limit=20&offset=0")
    const all = { search: " R-1 ", status: "void", branchId: "b1", from: "2027-01-01", to: "2027-01-31", page: 2 } as const
    expect(receiptListQuery(all)).toBe("q=R-1&status=void&branchId=b1&from=2027-01-01&to=2027-01-31&limit=20&offset=40")
  })

  test("knows whether anything narrows it", () => {
    expect(isFiltered({ ...emptyFilters, search: "  ", page: 3 })).toBe(false)
    for (const change of [{ search: "a" }, { status: "issued" as const }, { branchId: "b" }, { from: "2027-01-01" }, { to: "2027-01-01" }])
      expect(isFiltered({ ...emptyFilters, ...change })).toBe(true)
  })

  test("pages and date ranges", () => {
    expect([pageCount(0), pageCount(20), pageCount(21)]).toEqual([1, 1, 2])
    expect(shownRange(1, 5, 25)).toEqual({ from: 21, to: 25, total: 25 })
    expect([shownRange(0, 0, 0), shownRange(3, 0, 5)]).toEqual([null, null])
    expect([rangeIsReversed("2027-02-01", "2027-01-01"), rangeIsReversed("2027-01-01", "2027-01-01"), rangeIsReversed("2027-01-01", "")]).toEqual([true, false, false])
  })
})

describe("printing", () => {
  test("links by receipt or by payment, and reads them back", () => {
    expect(printHref({ receiptId: "r1" })).toBe("/receipts/print?id=r1")
    expect(printHref({ paymentId: "p1" })).toBe("/receipts/print?payment=p1")
    expect(printSource({ id: "r1" })).toBe("/admin/receipts/r1")
    expect(printSource({ payment: "p1" })).toBe("/admin/receipts/by-payment/p1")
    expect(printSource({ id: "../payments" })).toBe("/admin/receipts/..%2Fpayments")
    expect([printSource({}), printSource({ id: "" }), printSource({ id: ["a", "b"] })]).toEqual([null, null, null])
  })
})

test("each signature result reads differently", () => {
  const texts = [
    checkText({ valid: true, reason: null }),
    ...(["void", "tampered", "bad_signature", "not_found"] as const).map((reason) => checkText({ valid: false, reason })),
  ]
  expect(new Set(texts).size).toBe(5)
  expect(texts[0]).toContain("matches")
  expect(texts[2]).toContain("changed")
})

test("the signed-in person's name, contact and initials", () => {
  expect(accountView({ name: "Nadeesha de Silva", email: "n@x.lk", phone: null })).toEqual({ name: "Nadeesha de Silva", contact: "n@x.lk", initials: "NS" })
  expect(accountView({ name: "root", email: null, phone: "0771234567" })).toEqual({ name: "root", contact: "0771234567", initials: "R" })
  expect(accountView({ name: "r@x.lk", email: "r@x.lk", phone: null })).toEqual({ name: "r@x.lk", contact: "", initials: "R" })
  expect(accountView({ name: " ", email: "a@x.lk", phone: null })).toEqual({ name: "a@x.lk", contact: "", initials: "A" })
  expect(accountView({ name: null, email: null, phone: null })).toEqual({ name: "Signed in", contact: "", initials: "" })
  expect(accountView(undefined)).toEqual({ name: "Signed in", contact: "", initials: "" })
})
