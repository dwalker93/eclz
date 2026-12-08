import { describe, expect, test } from "bun:test"

import { termKeys } from "./keys"

describe("term query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(termKeys.list().slice(0, termKeys.all.length)).toEqual([...termKeys.all])
  })
  test("the root is its own feature", () => {
    expect(termKeys.all[0]).toBe("terms")
  })
})
