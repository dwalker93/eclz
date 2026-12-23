import { describe, expect, test } from "bun:test"

import {
  accessState,
  blockerText,
  entryRuleText,
  money,
  nextTab,
  pageCount,
  payoutListQuery,
  periodText,
  rangeIsReversed,
  shiftDay,
  shownRange,
  tabCount,
} from "./payout-view"

const base = { tab: "all" as const, search: "", from: "", to: "", page: 0 }

describe("the register request", () => {
  test("asks for one page and leaves out what is empty", () => {
    expect(payoutListQuery(base).toString()).toBe("limit=20&offset=0")
    expect(payoutListQuery({ ...base, search: "   " }).toString()).toBe("limit=20&offset=0")
  })
  test("sends the tab, the page and a trimmed, cut search", () => {
    const q = payoutListQuery({ ...base, tab: "paid", page: 2, search: `  ${"a".repeat(120)} ` })
    expect([q.get("status"), q.get("offset"), q.get("q")?.length]).toEqual(["paid", "40", 100])
    expect(payoutListQuery({ ...base, page: -1 }).get("offset")).toBe("0")
  })
  test("moves the range on a day, because the server stores the day after the last one", () => {
    const q = payoutListQuery({ ...base, from: "2026-12-31", to: "2028-02-28" })
    expect([q.get("from"), q.get("to")]).toEqual(["2027-01-01", "2028-02-29"])
  })
  test("notices a reversed range", () => {
    expect(rangeIsReversed("2026-02-02", "2026-02-01")).toBe(true)
    expect(rangeIsReversed("2026-02-01", "2026-02-01")).toBe(false)
    expect(rangeIsReversed("", "2026-02-01")).toBe(false)
    expect(rangeIsReversed("2026-02-01", "")).toBe(false)
  })
})

describe("tabs and pages", () => {
  test("counts each tab, All being the three together", () => {
    const counts = { draft: 1, approved: 2, paid: 4 }
    expect([tabCount(counts, "all"), tabCount(counts, "approved"), tabCount(undefined, "all")]).toEqual([7, 2, null])
  })
  test("arrow keys wrap around", () => {
    expect([nextTab("all", "ArrowLeft"), nextTab("paid", "ArrowRight"), nextTab("draft", "ArrowRight"), nextTab("draft", "Enter")]).toEqual(["paid", "all", "approved", null])
  })
  test("counts pages and the rows shown", () => {
    expect([pageCount(0), pageCount(20), pageCount(21)]).toEqual([1, 1, 2])
    expect(shownRange(1, 5, 25)).toEqual({ from: 21, to: 25, total: 25 })
    expect([shownRange(0, 0, 3), shownRange(0, 3, 0)]).toEqual([null, null])
  })
})

describe("wording", () => {
  test("a period reads first day to last day, across a month, a year and a leap day", () => {
    expect(periodText("2026-11-01", "2026-12-01")).toBe("1 Nov – 30 Nov 2026")
    expect(periodText("2026-12-15", "2027-01-16")).toBe("15 Dec 2026 – 15 Jan 2027")
    expect(periodText("2028-02-01", "2028-03-01")).toBe("1 Feb – 29 Feb 2028")
    expect(periodText("2026-11-01", "2026-11-02")).toBe("1 Nov 2026")
    expect(shiftDay("2026-03-01", -1)).toBe("2026-02-28")
  })
  test("money keeps its sign and its cents", () => {
    expect([money("1500.00"), money("-500.00"), money("-0.50"), money("9000")]).toEqual(["LKR 1,500.00", "−LKR 500.00", "−LKR 0.50", "LKR 9,000.00"])
  })
  test("says how a commission was worked out", () => {
    const e = { calcTypeApplied: "percent" as const, rateApplied: "10.00", sharePercentApplied: "100.00", capped: false }
    expect(entryRuleText(e)).toBe("10% commission")
    expect(entryRuleText({ ...e, calcTypeApplied: "fixed_per_student_month", rateApplied: "500.00", sharePercentApplied: "50.00", capped: true })).toBe(
      "LKR 500.00 per student-month, 50% share, limited to the base",
    )
  })
  test("each blocker has its own words", () => {
    expect(blockerText("no_entries")).not.toBe(blockerText("net_not_positive"))
    expect(blockerText("no_entries")).toContain("no unpaid earnings")
  })
  test("tells a lasting refusal from a failure worth trying again", () => {
    expect(accessState({ status: 403, code: "module_disabled" })).toBe("module_off")
    expect(accessState({ status: 403, code: "forbidden" })).toBe("forbidden")
    expect([accessState({ status: 500, code: "error" }), accessState(null)]).toEqual([null, null])
  })
})
