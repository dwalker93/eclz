import { describe, expect, test } from "bun:test"

import {
  clampPage,
  courseFilterOptions,
  discountText,
  effectText,
  FEE_EXCEPTION_PAGE_SIZE,
  FEE_EXCEPTION_SEARCH_MAX,
  feeExceptionListQuery,
  hasActiveFilters,
  nextTab,
  pageCount,
  shownRange,
  summaryCards,
  tabCount,
  tabLabel,
} from "./fee-exception-view"
import type { FeeExceptionSummary } from "./types"

const base = { search: "", page: 0, status: "active", courseId: "all", kind: "all" }

describe("the list request", () => {
  test("asks for one page and the standing, and leaves out a filter that is all or empty", () => {
    expect(feeExceptionListQuery(base).toString()).toBe("limit=20&offset=0&status=active")
    expect(feeExceptionListQuery({ ...base, status: "all", courseId: "", kind: "all" }).toString()).toBe("limit=20&offset=0")
  })
  test("a search is at most 100 characters, the most the server accepts, and exactly 100 is sent whole", () => {
    expect(FEE_EXCEPTION_SEARCH_MAX).toBe(100)
    expect(feeExceptionListQuery({ ...base, search: "x".repeat(100) }).get("q")).toBe("x".repeat(100))
    expect(feeExceptionListQuery({ ...base, search: `  ${"y".repeat(100)}  ` }).get("q")).toBe("y".repeat(100))
    expect(feeExceptionListQuery({ ...base, search: "z".repeat(150) }).get("q")).toBe("z".repeat(100))
    expect(feeExceptionListQuery({ ...base, search: "   " }).has("q")).toBe(false)
  })
  test("sends the search trimmed, the filters, and the offset of the page", () => {
    const qs = feeExceptionListQuery({ search: "  alice ", page: 2, status: "ended", courseId: "c1", kind: "discount" })
    expect(qs.get("q")).toBe("alice")
    expect(qs.get("status")).toBe("ended")
    expect(qs.get("courseId")).toBe("c1")
    expect(qs.get("kind")).toBe("discount")
    expect(qs.get("offset")).toBe(String(2 * FEE_EXCEPTION_PAGE_SIZE))
  })
  test("a blank search is not sent, and a negative page asks for the first", () => {
    expect(feeExceptionListQuery({ ...base, search: "   ", page: -3 }).has("q")).toBe(false)
    expect(feeExceptionListQuery({ ...base, page: -3 }).get("offset")).toBe("0")
  })
  test("the filters are active for a search, a class or a kind, but not for the standing", () => {
    expect(hasActiveFilters(base)).toBe(false)
    expect(hasActiveFilters({ ...base, search: "  " })).toBe(false)
    expect(hasActiveFilters({ ...base, search: "a" })).toBe(true)
    expect(hasActiveFilters({ ...base, courseId: "c1" })).toBe(true)
    expect(hasActiveFilters({ ...base, kind: "discount" })).toBe(true)
    const ended = { ...base, status: "ended" }
    expect(hasActiveFilters(ended)).toBe(false)
  })
})

describe("paging", () => {
  test("page count rounds up and is never below one", () => {
    expect(pageCount(0)).toBe(1)
    expect(pageCount(20)).toBe(1)
    expect(pageCount(21)).toBe(2)
  })
  test("a page past the last becomes the last; a negative one the first", () => {
    expect(clampPage(5, 21)).toBe(1)
    expect(clampPage(-1, 21)).toBe(0)
    expect(clampPage(0, 0)).toBe(0)
  })
  test("the shown range is 1-based and null when empty", () => {
    expect(shownRange(0, 20, 53)).toEqual({ from: 1, to: 20, total: 53 })
    expect(shownRange(2, 13, 53)).toEqual({ from: 41, to: 53, total: 53 })
    expect(shownRange(0, 0, 0)).toBeNull()
  })
})

describe("the tabs", () => {
  test("arrow keys move between tabs and wrap; other keys do nothing", () => {
    expect(nextTab("active", "ArrowRight")).toBe("scheduled")
    expect(nextTab("ended", "ArrowRight")).toBe("active")
    expect(nextTab("active", "ArrowLeft")).toBe("ended")
    expect(nextTab("scheduled", "Enter")).toBeNull()
  })
  test("the active tab reads 'Active now'", () => {
    expect(tabLabel("active")).toBe("Active now")
    expect(tabLabel("scheduled")).toBe("Scheduled")
  })
  test("a tab's count comes from the cards, and is null until they load", () => {
    const s: FeeExceptionSummary = { total: 6, active: 3, scheduled: 2, ended: 1, alternateOptions: 2, discounts: 4, enabled: true }
    expect(tabCount(s, "scheduled")).toBe(2)
    expect(tabCount(undefined, "active")).toBeNull()
  })
})

describe("the wording of an effect", () => {
  test("a percentage drops trailing zeros; a fixed amount shows decimals only when there are some", () => {
    expect(discountText("percent", "10.00")).toBe("10% off")
    expect(discountText("percent", "12.50")).toBe("12.5% off")
    expect(discountText("fixed", "500.00")).toBe("LKR 500 off")
    expect(discountText("fixed", "1500.50")).toBe("LKR 1,500.50 off")
    expect(discountText(null, null)).toBe("Discount")
  })
  test("an alternate option names the fee option that replaces the enrolled one", () => {
    expect(effectText({ kind: "alternate_option", alternateFeeName: "Termly", discountType: null, discountValue: null })).toBe("Alternate: Termly")
    expect(effectText({ kind: "alternate_option", alternateFeeName: null, discountType: null, discountValue: null })).toBe("Alternate fee option")
    expect(effectText({ kind: "discount", alternateFeeName: null, discountType: "percent", discountValue: "25.00" })).toBe("25% off")
  })
})

describe("the cards and filter options", () => {
  const s: FeeExceptionSummary = { total: 9, active: 4, scheduled: 3, ended: 2, alternateOptions: 5, discounts: 4, enabled: true }
  test("four cards; scheduled and ended are added together", () => {
    const cards = summaryCards(s)
    expect(cards.map((c) => [c.key, c.value])).toEqual([
      ["active", 4],
      ["alternateOptions", 5],
      ["discounts", 4],
      ["notApplying", 5],
    ])
  })
  test("no counts yet: every card is null, not zero", () => {
    expect(summaryCards(undefined).map((c) => c.value)).toEqual([null, null, null, null])
  })
  test("the class filter names the branch and starts with all", () => {
    const options = courseFilterOptions([{ id: "c1", name: "Maths", branch: { name: "Main" } }])
    expect(options[0]).toEqual({ value: "all", label: "All courses" })
    expect(options[1]).toEqual({ value: "c1", label: "Maths · Main" })
    expect(courseFilterOptions(undefined)).toHaveLength(1)
  })
})
