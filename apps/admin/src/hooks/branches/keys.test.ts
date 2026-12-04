import { describe, expect, test } from "bun:test"

import { branchKeys } from "./keys"

describe("branch query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(branchKeys.list().slice(0, branchKeys.all.length)).toEqual([...branchKeys.all])
  })
  test("the root is its own feature, apart from students", () => {
    expect(branchKeys.all[0]).toBe("branches")
  })
})
