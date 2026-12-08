import { describe, expect, test } from "bun:test"

import { feeStructureKeys } from "./keys"

describe("fee structure query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(feeStructureKeys.list().slice(0, feeStructureKeys.all.length)).toEqual([...feeStructureKeys.all])
  })
  test("the root is its own feature", () => {
    expect(feeStructureKeys.all[0]).toBe("fee-structures")
  })
})
