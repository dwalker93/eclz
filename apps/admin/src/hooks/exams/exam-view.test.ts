import { describe, expect, test } from "bun:test"

import {
  ALL,
  EXAM_PAGE_SIZE,
  clampPage,
  coursesText,
  examActions,
  examListQuery,
  examTabs,
  hasActiveFilters,
  nextTab,
  pageCount,
  questionListQuery,
  shownRange,
  tabCount,
  tabLabel,
  whenText,
} from "./exam-view"
import { unwrapExam } from "./use-exam-mutations"
import type { ExamListParams } from "./types"

const params = (over: Partial<ExamListParams> = {}): ExamListParams => ({ page: 0, tab: "all", search: "", mode: ALL, courseId: ALL, branchId: ALL, ...over })

describe("examListQuery", () => {
  test("the All tab sends no status; any other tab sends its own", () => {
    expect(examListQuery(params()).get("status")).toBeNull()
    expect(examListQuery(params({ tab: "closed" })).get("status")).toBe("closed")
  })
  test("pages by twenty", () => {
    const qs = examListQuery(params({ page: 2 }))
    expect([qs.get("limit"), qs.get("offset")]).toEqual(["20", "40"])
    expect(examListQuery(params({ page: -1 })).get("offset")).toBe("0")
    expect(EXAM_PAGE_SIZE).toBe(20)
  })
  test("trims and cuts the search to 100 characters, and keeps % as it is", () => {
    expect(examListQuery(params({ search: " 50% " })).get("q")).toBe("50%")
    expect(examListQuery(params({ search: "x".repeat(130) })).get("q")).toHaveLength(100)
    expect(examListQuery(params({ search: "  " })).get("q")).toBeNull()
  })
  test("leaves out all-valued filters and sends real ones", () => {
    const none = examListQuery(params())
    expect([none.get("mode"), none.get("courseId"), none.get("branchId")]).toEqual([null, null, null])
    const some = examListQuery(params({ mode: "paper", courseId: "c1", branchId: "b1" }))
    expect([some.get("mode"), some.get("courseId"), some.get("branchId")]).toEqual(["paper", "c1", "b1"])
  })
  test("the picker query always names the lecturer and pages by twenty", () => {
    const qs = questionListQuery("l1", " france ", 1)
    expect([qs.get("lecturerId"), qs.get("q"), qs.get("limit"), qs.get("offset")]).toEqual(["l1", "france", "20", "20"])
    expect(questionListQuery("l1", "  ", 0).get("q")).toBeNull()
    expect(questionListQuery("l1", "x".repeat(150), 0).get("q")).toHaveLength(100)
  })
})

describe("filters, paging and tabs", () => {
  test("the tab is not a filter; each other control is", () => {
    expect(hasActiveFilters(params({ tab: "draft" }))).toBe(false)
    expect(hasActiveFilters(params({ search: " " }))).toBe(false)
    for (const over of [{ search: "a" }, { mode: "paper" }, { courseId: "c" }, { branchId: "b" }]) expect(hasActiveFilters(params(over))).toBe(true)
  })
  test("page count, clamp and range", () => {
    expect([pageCount(0), pageCount(20), pageCount(21)]).toEqual([1, 1, 2])
    expect([clampPage(9, 21), clampPage(-3, 21), clampPage(0, 0)]).toEqual([1, 0, 0])
    expect(shownRange(1, 1, 21)).toEqual({ from: 21, to: 21, total: 21 })
    expect(shownRange(0, 0, 0)).toBeNull()
  })
  test("All, Draft, Published and Closed; arrow keys wrap", () => {
    expect(examTabs.map(tabLabel)).toEqual(["All", "Draft", "Published", "Closed"])
    expect(nextTab("all", "ArrowLeft")).toBe("closed")
    expect(nextTab("closed", "ArrowRight")).toBe("all")
    expect(nextTab("draft", "ArrowRight")).toBe("published")
    expect(nextTab("draft", "a")).toBeNull()
  })
  test("counts are unknown until loaded; All is their sum", () => {
    expect(tabCount(undefined, "all")).toBeNull()
    expect(tabCount({ draft: 1, published: 2, closed: 3 }, "all")).toBe(6)
    expect(tabCount({ draft: 1, published: 2, closed: 3 }, "closed")).toBe(3)
  })
})

describe("text", () => {
  const day = (d: string) => `D:${d}`
  test("a paper exam reads as its day, an online one as its window in the organization's zone", () => {
    expect(whenText({ mode: "paper", examDate: "2027-03-20", opensAt: null, closesAt: null }, "UTC", day)).toBe("D:2027-03-20")
    expect(whenText({ mode: "paper", examDate: null, opensAt: null, closesAt: null }, "UTC", day)).toBe("No date")
    expect(whenText({ mode: "online_mcq", examDate: null, opensAt: null, closesAt: null }, "UTC", day)).toBe("No window")
    const t = whenText({ mode: "online_mcq", examDate: null, opensAt: "2027-03-10T08:00:00.000Z", closesAt: "2027-03-10T12:00:00.000Z" }, "UTC", day)
    expect(t).toContain(" to ")
  })
  test("courses show two names and how many more", () => {
    expect(coursesText([])).toBe("No course")
    expect(coursesText([{ name: "A" }, { name: "B" }])).toBe("A, B")
    expect(coursesText([{ name: "A" }, { name: "B" }, { name: "C" }, { name: "D" }])).toBe("A, B +2")
  })
})

describe("examActions", () => {
  test("a draft online exam can have questions edited and is published once it has one", () => {
    expect(examActions("draft", "online_mcq", 0)).toEqual({ editQuestions: true, publish: false, close: false })
    expect(examActions("draft", "online_mcq", 1)).toEqual({ editQuestions: true, publish: true, close: false })
  })
  test("a draft paper exam has no questions to edit and publishes as it is", () => {
    expect(examActions("draft", "paper", 0)).toEqual({ editQuestions: false, publish: true, close: false })
  })
  test("only a published exam can be closed, and a closed one has no action", () => {
    expect(examActions("published", "online_mcq", 3)).toEqual({ editQuestions: false, publish: false, close: true })
    expect(examActions("closed", "paper", 0)).toEqual({ editQuestions: false, publish: false, close: false })
  })
})

describe("what publish and close answer", () => {
  test("the routes wrap the service's result in { exam }, and callers read the service's own fields", () => {
    const published = unwrapExam({ exam: { exam: { id: "e1" }, notifications: 12 } as { exam: { id: string }; notifications: number } })
    expect(published.notifications).toBe(12)
    const closed = unwrapExam({ exam: { exam: { id: "e1" }, expired: 3 } as { exam: { id: string }; expired: number } })
    expect(closed.expired).toBe(3)
  })
})
