import { describe, expect, test } from "bun:test"

import {
  attachableCourses,
  contentListQuery,
  emptyFilters,
  fileSizeText,
  isFiltered,
  pageCount,
  shownRange,
  statusMove,
} from "./content-view"

describe("the list's question", () => {
  test("sends only what narrows it, with the page", () => {
    expect(contentListQuery(emptyFilters)).toBe("limit=20&offset=0")
    expect(
      contentListQuery({
        search: " waves ",
        kind: "recording",
        accessType: "paid",
        status: "draft",
        lecturerId: "l1",
        branchId: "b1",
        page: 2,
      })
    ).toBe("q=waves&kind=recording&accessType=paid&status=draft&lecturerId=l1&branchId=b1&limit=20&offset=40")
  })
  test("knows whether it is narrowed", () => {
    expect(isFiltered(emptyFilters)).toBe(false)
    expect(isFiltered({ ...emptyFilters, search: "  " })).toBe(false)
    expect(isFiltered({ ...emptyFilters, search: "a" })).toBe(true)
    expect(isFiltered({ ...emptyFilters, branchId: "b1" })).toBe(true)
  })
  test("pages and ranges", () => {
    expect([pageCount(0), pageCount(20), pageCount(21)]).toEqual([1, 1, 2])
    expect(shownRange(1, 5, 25)).toEqual({ from: 21, to: 25, total: 25 })
    expect(shownRange(0, 0, 0)).toBeNull()
    expect(shownRange(3, 0, 25)).toBeNull()
  })
})

describe("item actions", () => {
  test("each status has one move", () => {
    expect(statusMove("draft")).toEqual({ to: "published", label: "Publish" })
    expect(statusMove("published")).toEqual({ to: "archived", label: "Archive" })
    expect(statusMove("archived")).toEqual({ to: "published", label: "Publish again" })
  })
  test("a course holding the item is not offered again", () => {
    const course = (id: string) => ({ id, name: id, branchId: "b", sections: [] })
    const placed = { courseId: "a", courseName: "a", branchId: "b", sectionId: null, sectionTitle: null, canRemove: true }
    expect(attachableCourses([course("a"), course("b")], [placed]).map((c) => c.id)).toEqual(["b"])
  })
  test("file sizes", () => {
    expect([fileSizeText(900), fileSizeText(5000), fileSizeText(2.5 * 1024 * 1024)]).toEqual(["900 B", "5 KB", "2.5 MB"])
  })
})
