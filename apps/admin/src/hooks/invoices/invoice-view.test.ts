import { describe, expect, test } from "bun:test"

import {
  ALL,
  INVOICE_PAGE_SIZE,
  clampPage,
  dateRangeError,
  groupItems,
  hasActiveFilters,
  hasActivePayments,
  invoiceListQuery,
  invoiceTabs,
  isAdjustable,
  itemText,
  nextTab,
  pageCount,
  shownRange,
  tabCount,
  countsKey,
  visibleCounts,
  tabLabel,
} from "./invoice-view"
import type { InvoiceItem, InvoiceListParams } from "./types"

const params = (over: Partial<InvoiceListParams> = {}): InvoiceListParams => ({
  page: 0,
  tab: "all",
  search: "",
  branchId: ALL,
  issuedFrom: "",
  issuedTo: "",
  dueFrom: "",
  dueTo: "",
  ...over,
})

const item = (over: Partial<InvoiceItem>): InvoiceItem => ({
  id: "i",
  invoiceId: "inv",
  kind: "package_fee",
  description: null,
  amount: "100.00",
  appliesToItemId: null,
  cancelledAt: null,
  periodStart: null,
  periodEnd: null,
  courseName: null,
  createdAt: "2026-12-01T00:00:00Z",
  ...over,
})

describe("invoiceListQuery", () => {
  test("the All tab sends no status; any other tab sends its own", () => {
    expect(invoiceListQuery(params()).get("status")).toBeNull()
    expect(invoiceListQuery(params({ tab: "waived" })).get("status")).toBe("waived")
  })

  test("pages by twenty", () => {
    const qs = invoiceListQuery(params({ page: 3 }))
    expect([qs.get("limit"), qs.get("offset")]).toEqual(["20", "60"])
    expect(invoiceListQuery(params({ page: -2 })).get("offset")).toBe("0")
    expect(INVOICE_PAGE_SIZE).toBe(20)
  })

  test("trims and cuts the search to 100 characters, and sends % as it is", () => {
    expect(invoiceListQuery(params({ search: "  100%  " })).get("q")).toBe("100%")
    expect(invoiceListQuery(params({ search: "x".repeat(150) })).get("q")).toHaveLength(100)
    expect(invoiceListQuery(params({ search: "   " })).get("q")).toBeNull()
  })

  test("leaves out an all-branches filter and sends a real branch", () => {
    expect(invoiceListQuery(params()).get("branchId")).toBeNull()
    expect(invoiceListQuery(params({ branchId: "b1" })).get("branchId")).toBe("b1")
  })

  test("every range end is sent when it is a whole day", () => {
    const qs = invoiceListQuery(params({ issuedFrom: "2026-12-01", issuedTo: "2026-12-31", dueFrom: "2027-01-01", dueTo: "2027-01-31" }))
    expect([qs.get("issuedFrom"), qs.get("issuedTo"), qs.get("dueFrom"), qs.get("dueTo")]).toEqual(["2026-12-01", "2026-12-31", "2027-01-01", "2027-01-31"])
  })

  test("sends each range end only as a whole day", () => {
    const qs = invoiceListQuery(params({ issuedFrom: "2026-12-01", issuedTo: "2026-12", dueFrom: "x", dueTo: "2027-01-31" }))
    expect([qs.get("issuedFrom"), qs.get("issuedTo"), qs.get("dueFrom"), qs.get("dueTo")]).toEqual(["2026-12-01", null, null, "2027-01-31"])
  })
})

describe("filters", () => {
  test("the tab is not a filter; each of the others is", () => {
    expect(hasActiveFilters(params({ tab: "paid" }))).toBe(false)
    expect(hasActiveFilters(params({ search: " " }))).toBe(false)
    for (const over of [{ search: "a" }, { branchId: "b" }, { issuedFrom: "2026-12-01" }, { issuedTo: "2026-12-01" }, { dueFrom: "2026-12-01" }, { dueTo: "2026-12-01" }])
      expect(hasActiveFilters(params(over))).toBe(true)
  })

  test("a range that ends before it starts is named; an open or ordered one is fine", () => {
    expect(dateRangeError("2026-12-02", "2026-12-01", "issue")).toBe("The first issue day is after the last.")
    expect(dateRangeError("2026-12-01", "2026-12-01", "issue")).toBeNull()
    expect(dateRangeError("", "2026-12-01", "due")).toBeNull()
    expect(dateRangeError("2026-12-01", "", "due")).toBeNull()
  })
})

describe("paging", () => {
  test("page count, clamp and range", () => {
    expect([pageCount(0), pageCount(20), pageCount(21)]).toEqual([1, 1, 2])
    expect([clampPage(5, 21), clampPage(-1, 21), clampPage(0, 0)]).toEqual([1, 0, 0])
    expect(shownRange(1, 20, 53)).toEqual({ from: 21, to: 40, total: 53 })
    expect(shownRange(0, 0, 0)).toBeNull()
    expect(shownRange(2, 0, 30)).toBeNull()
  })
})

describe("tabs", () => {
  test("All, Pending, Partial, Overdue, Paid, Waived and Cancelled, in that order", () => {
    expect(invoiceTabs.map(tabLabel)).toEqual(["All", "Pending", "Partial", "Overdue", "Paid", "Waived", "Cancelled"])
  })

  test("arrow keys wrap; other keys do nothing", () => {
    expect(nextTab("all", "ArrowLeft")).toBe("cancelled")
    expect(nextTab("cancelled", "ArrowRight")).toBe("all")
    expect(nextTab("paid", "ArrowRight")).toBe("waived")
    expect(nextTab("paid", "Enter")).toBeNull()
  })

  test("counts are unknown until loaded; All is the sum of the standings", () => {
    const counts = { pending: 1, partial: 2, paid: 3, overdue: 4, waived: 5, cancelled: 6 }
    expect(tabCount(undefined, "all")).toBeNull()
    expect(tabCount(counts, "all")).toBe(21)
    expect(tabCount(counts, "waived")).toBe(5)
  })
})

describe("items", () => {
  test("a description, else the kind in words", () => {
    expect(itemText({ description: " Books ", kind: "content" })).toBe("Books")
    expect(itemText({ description: "  ", kind: "package_fee" })).toBe("package fee")
    expect(itemText({ description: null, kind: "recurring_fee" })).toBe("recurring fee")
  })

  test("a discount sits under the fee it reduces, in order, and a negative adjustment with it", () => {
    const fee = item({ id: "fee" })
    const books = item({ id: "books", kind: "content" })
    const d1 = item({ id: "d1", kind: "discount", amount: "-10.00", appliesToItemId: "fee" })
    const d2 = item({ id: "d2", kind: "adjustment", amount: "-5.00", appliesToItemId: "fee" })
    const groups = groupItems([fee, d1, books, d2])
    expect(groups.map((g) => [g.item.id, g.reductions.map((r) => r.id)])).toEqual([["fee", ["d1", "d2"]], ["books", []]])
  })

  test("a positive adjustment that names another item is a charge of its own, and a discount on it is shown under it", () => {
    const fee = item({ id: "fee" })
    const extra = item({ id: "extra", kind: "adjustment", amount: "200.00", appliesToItemId: "fee" })
    const d = item({ id: "d", kind: "discount", amount: "-20.00", appliesToItemId: "extra" })
    const groups = groupItems([fee, extra, d])
    expect(groups.map((g) => [g.item.id, g.reductions.map((r) => r.id)])).toEqual([["fee", []], ["extra", ["d"]]])
  })

  test("a reduction of a reduction is not hidden either", () => {
    const fee = item({ id: "fee" })
    const d1 = item({ id: "d1", kind: "discount", amount: "-10.00", appliesToItemId: "fee" })
    const odd = item({ id: "odd", kind: "adjustment", amount: "-1.00", appliesToItemId: "d1" })
    const seen = groupItems([fee, d1, odd]).flatMap((g) => [g.item.id, ...g.reductions.map((r) => r.id)])
    expect(seen.sort()).toEqual(["d1", "fee", "odd"])
  })

  test("a reduction whose charge is not on the invoice stays visible on its own", () => {
    const lone = item({ id: "d", kind: "discount", amount: "-10.00", appliesToItemId: "gone" })
    expect(groupItems([lone]).map((g) => g.item.id)).toEqual(["d"])
  })
})

describe("what can be done", () => {
  test("a cancelled invoice has no actions", () => {
    expect(isAdjustable("cancelled")).toBe(false)
    for (const s of ["pending", "partial", "paid", "overdue", "waived"] as const) expect(isAdjustable(s)).toBe(true)
  })

  test("only payments that still count block a cancel", () => {
    expect(hasActivePayments([])).toBe(false)
    expect(hasActivePayments([{ allocated: "0.00" }])).toBe(false)
    expect(hasActivePayments([{ allocated: "0.00" }, { allocated: "50.00" }])).toBe(true)
  })
})

describe("the counts shown while another answer loads", () => {
  const c1 = { draft: 1, issued: 2, partially_paid: 0, paid: 3, overdue: 0, void: 0 } as never
  const c2 = { draft: 9, issued: 9, partially_paid: 9, paid: 9, overdue: 9, void: 9 } as never
  const base = { search: "", branchId: "all", issuedFrom: "", issuedTo: "", dueFrom: "", dueTo: "" }

  test("the key ignores nothing but the tab and page, so each filter changes it", () => {
    const k = countsKey(base)
    expect(countsKey({ ...base })).toBe(k)
    for (const change of [{ search: "a" }, { branchId: "b1" }, { issuedFrom: "2027-01-01" }, { issuedTo: "2027-01-02" }, { dueFrom: "2027-01-03" }, { dueTo: "2027-01-04" }])
      expect(countsKey({ ...base, ...change })).not.toBe(k)
  })

  test("a settled answer's counts win; the last ones carry over only for the same filters", () => {
    const k = countsKey(base)
    expect(visibleCounts(c1, { key: "other", counts: c2 }, k)).toBe(c1)
    expect(visibleCounts(undefined, { key: k, counts: c2 }, k)).toBe(c2)
    expect(visibleCounts(undefined, { key: countsKey({ ...base, search: "x" }), counts: c2 }, k)).toBeUndefined()
    expect(visibleCounts(undefined, null, k)).toBeUndefined()
  })
})
