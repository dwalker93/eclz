import { describe, expect, test } from "bun:test"

import { subjectKeys } from "./keys"

describe("subject query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(subjectKeys.list().slice(0, subjectKeys.all.length)).toEqual([...subjectKeys.all])
  })
  test("the root is its own feature", () => {
    expect(subjectKeys.all[0]).toBe("subjects")
  })
})
