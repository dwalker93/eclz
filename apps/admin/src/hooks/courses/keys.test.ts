import { describe, expect, test } from "bun:test"

import { courseKeys } from "./keys"
import { nextCourseStatuses } from "./types"

describe("course query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(courseKeys.list().slice(0, courseKeys.all.length)).toEqual([...courseKeys.all])
  })
  test("the root is its own feature", () => {
    expect(courseKeys.all[0]).toBe("courses")
  })
})

describe("status moves", () => {
  test("archived is final and nothing skips from draft to closed", () => {
    expect(nextCourseStatuses.archived).toEqual([])
    expect(nextCourseStatuses.draft).not.toContain("closed")
  })
})
