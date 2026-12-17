import { describe, expect, test } from "bun:test"

import {
  ALL,
  clampPage,
  COMMISSION_RULE_PAGE_SIZE,
  commissionRuleListQuery,
  hasActiveFilters,
  lecturerFilterOptions,
  nextTab,
  pageCount,
  rateText,
  scopeKindOf,
  scopeText,
  shownRange,
  summaryCards,
  tabCount,
  tabLabel,
} from "./commission-rule-view"
import type { CommissionRuleSummary } from "./types"

const base = { search: "", page: 0, tab: "active" as const, lecturerId: "all", scope: "all", calcType: "all" }
const none = { courseId: null, courseName: null, subjectId: null, subjectName: null, gradeLevelId: null, gradeLevelName: null }

describe("the list request", () => {
  test("asks for one page and the standing, and leaves out a filter that is all or empty", () => {
    expect(commissionRuleListQuery(base).toString()).toBe("limit=20&offset=0&status=active")
    expect(commissionRuleListQuery({ ...base, lecturerId: "", scope: "all" }).toString()).toBe("limit=20&offset=0&status=active")
  })
  test("the All rules tab sends no status", () => {
    expect(commissionRuleListQuery({ ...base, tab: "all" }).has("status")).toBe(false)
  })
  test("sends the search trimmed, each filter, and the offset of the page", () => {
    const qs = commissionRuleListQuery({ search: "  ada ", page: 2, tab: "ended", lecturerId: "l1", scope: "course", calcType: "percent" })
    expect(qs.get("q")).toBe("ada")
    expect(qs.get("status")).toBe("ended")
    expect(qs.get("lecturerId")).toBe("l1")
    expect(qs.get("scope")).toBe("course")
    expect(qs.get("calcType")).toBe("percent")
    expect(qs.get("offset")).toBe(String(2 * COMMISSION_RULE_PAGE_SIZE))
  })
  test("a blank search is not sent, and a negative page asks for the first", () => {
    expect(commissionRuleListQuery({ ...base, search: "   ", page: -3 }).has("q")).toBe(false)
    // The API refuses a search over 100 characters: a longer one is cut, one of exactly 100 is kept whole.
    expect(commissionRuleListQuery({ ...base, search: "a".repeat(100) }).get("q")).toBe("a".repeat(100))
    expect(commissionRuleListQuery({ ...base, search: "a".repeat(101) }).get("q")).toBe("a".repeat(100))
    expect(commissionRuleListQuery({ ...base, search: `  ${"b".repeat(100)}  ` }).get("q")).toBe("b".repeat(100))
    expect(commissionRuleListQuery({ ...base, page: -3 }).get("offset")).toBe("0")
  })
  test("the filters are active for a search, a lecturer, a scope or a calculation, but not for the tab", () => {
    expect(hasActiveFilters(base)).toBe(false)
    expect(hasActiveFilters({ ...base, search: " " })).toBe(false)
    expect(hasActiveFilters({ ...base, search: "a" })).toBe(true)
    expect(hasActiveFilters({ ...base, lecturerId: "l1" })).toBe(true)
    expect(hasActiveFilters({ ...base, scope: "subject" })).toBe(true)
    expect(hasActiveFilters({ ...base, calcType: "fixed_per_student_month" })).toBe(true)
  })
})

describe("paging", () => {
  test("pages of twenty, at least one", () => {
    expect([0, 1, 20, 21, 40, 41].map(pageCount)).toEqual([1, 1, 1, 2, 2, 3])
  })
  test("a page past the end falls back to the last, and a negative one to the first", () => {
    expect(clampPage(5, 41)).toBe(2)
    expect(clampPage(1, 41)).toBe(1)
    expect(clampPage(-1, 41)).toBe(0)
    expect(clampPage(3, 0)).toBe(0)
  })
  test("the range shown is 1-based, and null for nothing", () => {
    expect(shownRange(0, 20, 53)).toEqual({ from: 1, to: 20, total: 53 })
    expect(shownRange(2, 13, 53)).toEqual({ from: 41, to: 53, total: 53 })
    expect(shownRange(0, 0, 0)).toBeNull()
    expect(shownRange(1, 0, 20)).toBeNull()
  })
})

describe("the tabs", () => {
  test("labels", () => {
    expect(["active", "scheduled", "ended", "all"].map((t) => tabLabel(t as never))).toEqual(["Active now", "Scheduled", "Ended", "All rules"])
  })
  test("arrow keys move and wrap; other keys do nothing", () => {
    expect(nextTab("active", "ArrowRight")).toBe("scheduled")
    expect(nextTab("all", "ArrowRight")).toBe("active")
    expect(nextTab("active", "ArrowLeft")).toBe("all")
    expect(nextTab("ended", "ArrowLeft")).toBe("scheduled")
    expect(nextTab("active", "Enter")).toBeNull()
  })
})

describe("a rule in words", () => {
  test("the scope kind comes from the ids it names", () => {
    expect(scopeKindOf({ ...none, courseId: "c" })).toBe("course")
    expect(scopeKindOf({ ...none, courseId: "c", subjectId: "s" })).toBe("course")
    expect(scopeKindOf({ ...none, subjectId: "s", gradeLevelId: "g" })).toBe("subject_grade")
    expect(scopeKindOf({ ...none, subjectId: "s" })).toBe("subject")
    expect(scopeKindOf(none)).toBe("default")
  })
  test("what each scope covers", () => {
    expect(scopeText({ ...none, courseId: "c", courseName: "Maths G6" })).toBe("Maths G6")
    expect(scopeText({ ...none, subjectId: "s", subjectName: "Maths", gradeLevelId: "g", gradeLevelName: "Grade 6" })).toBe("Maths · Grade 6")
    expect(scopeText({ ...none, subjectId: "s", subjectName: "Maths" })).toBe("Maths")
    expect(scopeText(none)).toBe("Every course the lecturer teaches")
  })
  test("a rate reads as a percentage or an amount per student-month", () => {
    expect(rateText("percent", "20.00")).toBe("20%")
    expect(rateText("percent", "12.50")).toBe("12.5%")
    expect(rateText("percent", "0.00")).toBe("0%")
    expect(rateText("fixed_per_student_month", "500.00")).toBe("LKR 500 / student / month")
    expect(rateText("fixed_per_student_month", "1250.50")).toBe("LKR 1,250.50 / student / month")
  })
})

const summary: CommissionRuleSummary = { total: 9, active: 4, scheduled: 2, ended: 3, percent: 6, fixed: 3, lecturersWithoutRule: 2, enabled: true }

describe("the cards and counts", () => {
  test("four cards over the counts, and the no-rule card warns while it is above zero", () => {
    const cards = summaryCards(summary)
    expect(cards.map((c) => [c.key, c.value, c.warn ?? false])).toEqual([
      ["active", 4, false],
      ["percent", 6, false],
      ["fixed", 3, false],
      ["withoutRule", 2, true],
    ])
    expect(summaryCards({ ...summary, lecturersWithoutRule: 0 })[3]!.warn).toBe(false)
  })
  test("every value is null until the counts are known", () => {
    const cards = summaryCards(undefined)
    expect(cards.map((c) => c.value)).toEqual([null, null, null, null])
    expect(cards[3]!.warn).toBe(false)
  })
  test("a tab counts its standing, and All rules counts everything", () => {
    expect(["active", "scheduled", "ended", "all"].map((t) => tabCount(summary, t as never))).toEqual([4, 2, 3, 9])
    expect(tabCount(undefined, "active")).toBeNull()
  })
})

describe("the lecturer filter", () => {
  test("starts with all lecturers, then each by name", () => {
    expect(lecturerFilterOptions([{ id: "a", fullName: "Ada" }])).toEqual([{ value: ALL, label: "All lecturers" }, { value: "a", label: "Ada" }])
    expect(lecturerFilterOptions(undefined)).toEqual([{ value: ALL, label: "All lecturers" }])
  })
})
