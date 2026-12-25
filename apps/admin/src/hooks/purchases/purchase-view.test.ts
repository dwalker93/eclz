import { describe, expect, test } from "bun:test"

import {
  emptyFilters,
  handoverState,
  isFiltered,
  pageCount,
  purchaseListQuery,
  rangeIsReversed,
  saleBranches,
  shownRange,
  whenText,
} from "./purchase-view"

describe("the list's question", () => {
  test("sends only what narrows it, with the page", () => {
    expect(purchaseListQuery(emptyFilters)).toBe("limit=20&offset=0")
    expect(
      purchaseListQuery({
        search: " amal ",
        status: "paid",
        channel: "physical",
        handover: "waiting",
        branchId: "b1",
        from: "2027-03-01",
        to: "2027-03-31",
        page: 2,
      })
    ).toBe("q=amal&status=paid&channel=physical&handover=waiting&branchId=b1&from=2027-03-01&to=2027-03-31&limit=20&offset=40")
  })
  test("knows whether it is narrowed", () => {
    expect(isFiltered(emptyFilters)).toBe(false)
    expect(isFiltered({ ...emptyFilters, search: " " })).toBe(false)
    for (const over of [{ search: "a" }, { from: "2027-01-01" }, { to: "2027-01-01" }, { branchId: "b" }])
      expect(isFiltered({ ...emptyFilters, ...over })).toBe(true)
  })
  test("a range is reversed only when both ends are given the wrong way round", () => {
    expect(rangeIsReversed("2027-02-01", "2027-01-01")).toBe(true)
    expect(rangeIsReversed("2027-01-01", "2027-01-01")).toBe(false)
    expect(rangeIsReversed("2027-02-01", "")).toBe(false)
  })
  test("pages and ranges", () => {
    expect([pageCount(0), pageCount(20), pageCount(21)]).toEqual([1, 1, 2])
    expect(shownRange(1, 5, 25)).toEqual({ from: 21, to: 25, total: 25 })
    expect(shownRange(0, 0, 0)).toBeNull()
    expect(shownRange(3, 0, 25)).toBeNull()
  })
})

describe("a purchase", () => {
  const p = { channel: "physical", status: "paid", handedOverAt: null, paymentReversed: false } as const
  test("handover standing", () => {
    expect(handoverState(p)).toBe("waiting")
    expect(handoverState({ ...p, status: "pending" })).toBe("locked")
    expect(handoverState({ ...p, status: "cancelled" })).toBe("none")
    expect(handoverState({ ...p, channel: "online" })).toBe("none")
    expect(handoverState({ ...p, handedOverAt: "x" })).toBe("done")
    expect(handoverState({ ...p, handedOverAt: "x", paymentReversed: true })).toBe("reversed")
  })
  test("times are shown in the organization's zone", () => {
    expect(whenText("2027-03-09T23:00:00Z", "Asia/Colombo")).toContain("10 Mar 2027")
  })
  test("an item is offered only where it is listed", () => {
    const branches = [{ id: "a", name: "A" }, { id: "b", name: "B" }]
    const item = { id: "i", title: "t", kind: "recording" as const, price: "1", branchIds: ["b"] }
    expect(saleBranches(item, branches).map((b) => b.id)).toEqual(["b"])
    expect(saleBranches(undefined, branches)).toEqual([])
  })
})
