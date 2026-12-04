import { describe, expect, test } from "bun:test"

import { lecturerKeys } from "./keys"

describe("lecturer query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(lecturerKeys.list().slice(0, lecturerKeys.all.length)).toEqual([...lecturerKeys.all])
  })
  test("the root is its own feature", () => {
    expect(lecturerKeys.all[0]).toBe("lecturers")
  })
})
