import { describe, expect, test } from "bun:test"

import { gradeLevelKeys } from "./keys"

describe("grade level query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(gradeLevelKeys.list().slice(0, gradeLevelKeys.all.length)).toEqual([...gradeLevelKeys.all])
  })
  test("the root is its own feature", () => {
    expect(gradeLevelKeys.all[0]).toBe("grade-levels")
  })
})
