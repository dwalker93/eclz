import { describe, expect, test } from "bun:test"

import { canConfirm, classText, confirmBlockedReason, countsText, decisionOptions, formatDay, hasReviewFilters, reviewQuery, runsQuery, seatsText } from "./promotions-view"

const counts = { move: 0, stay: 0, skip: 0, needs_review: 0 }

describe("queries", () => {
  test("runs: page size 20, offset from the page, status only when chosen", () => {
    expect(runsQuery({ status: "all", page: 0 }).toString()).toBe("limit=20&offset=0")
    expect(runsQuery({ status: "draft", page: 2 }).toString()).toBe("limit=20&offset=40&status=draft")
    expect(runsQuery({ status: "all", page: -3 }).get("offset")).toBe("0")
  })
  test("review: page size 50, search trimmed and cut at 100, decision only when chosen", () => {
    expect(reviewQuery({ search: "", decision: "all", page: 1 }).toString()).toBe("limit=50&offset=50")
    expect(reviewQuery({ search: "  amaya ", decision: "move", page: 0 }).toString()).toBe("limit=50&offset=0&q=amaya&decision=move")
    expect(reviewQuery({ search: "x".repeat(150), decision: "all", page: 0 }).get("q")).toHaveLength(100)
    expect(reviewQuery({ search: "x", decision: "all", page: -1 }).get("offset")).toBe("0")
  })
  test("filters count as active for a search or a decision", () => {
    expect(hasReviewFilters({ search: "  ", decision: "all" })).toBe(false)
    expect(hasReviewFilters({ search: "a", decision: "all" })).toBe(true)
    expect(hasReviewFilters({ search: "", decision: "stay" })).toBe(true)
  })
})

describe("labels", () => {
  test("counts text leaves out the empty ones", () => {
    expect(countsText({ move: 12, stay: 3, skip: 0, needs_review: 1 })).toBe("12 move · 3 stay · 1 needs review")
    expect(countsText({ ...counts, skip: 2 })).toBe("2 skip")
    expect(countsText(counts)).toBe("No items")
  })
  test("class text and seats", () => {
    expect(classText({ name: "Science 7", batchLabel: "B1", branch: "Colombo" })).toBe("Science 7 · B1 · Colombo")
    expect(classText({ name: "Science 7", batchLabel: null, branch: "Colombo" })).toBe("Science 7 · Colombo")
    expect(seatsText({ seatsLeft: null })).toBe("")
    expect(seatsText({ seatsLeft: 0 })).toBe("full")
    expect(seatsText({ seatsLeft: 1 })).toBe("1 seat left")
    expect(seatsText({ seatsLeft: 7 })).toBe("7 seats left")
  })
  test("decision filter options start with any", () => {
    expect(decisionOptions()[0]).toEqual({ value: "all", label: "Any decision" })
    expect(decisionOptions().map((o) => o.value)).toEqual(["all", "move", "stay", "skip", "needs_review"])
  })
})

describe("confirm", () => {
  test("only a draft with items and none needing review can be confirmed, and the reason says why", () => {
    expect(canConfirm({ status: "draft", items: 5, counts })).toBe(true)
    expect(confirmBlockedReason({ status: "draft", items: 5, counts })).toBeNull()
    expect(canConfirm({ status: "draft", items: 5, counts: { ...counts, needs_review: 1 } })).toBe(false)
    expect(confirmBlockedReason({ status: "draft", items: 5, counts: { ...counts, needs_review: 1 } })).toBe("1 item still needs a decision.")
    expect(confirmBlockedReason({ status: "draft", items: 5, counts: { ...counts, needs_review: 3 } })).toBe("3 items still need a decision.")
    expect(canConfirm({ status: "draft", items: 0, counts })).toBe(false)
    expect(confirmBlockedReason({ status: "draft", items: 0, counts })).toBe("There is nothing to promote.")
    expect(canConfirm({ status: "confirmed", items: 5, counts })).toBe(false)
    expect(confirmBlockedReason({ status: "discarded", items: 5, counts })).toBe("This run is discarded.")
  })
})

describe("formatDay", () => {
  test("a day is written out and never shifted; anything else is left as given", () => {
    expect(formatDay("2027-04-01")).toBe("1 Apr 2027")
    expect(formatDay("2027-12-31")).toBe("31 Dec 2027")
    expect(formatDay("soon")).toBe("soon")
    const tz = process.env.TZ
    try {
      process.env.TZ = "Pacific/Kiritimati"
      expect(formatDay("2027-04-01")).toBe("1 Apr 2027")
      process.env.TZ = "Pacific/Pago_Pago"
      expect(formatDay("2027-04-01")).toBe("1 Apr 2027")
    } finally {
      if (tz === undefined) delete process.env.TZ
      else process.env.TZ = tz
    }
  })
})
