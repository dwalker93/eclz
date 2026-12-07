import { describe, expect, test } from "bun:test"

import { intakeKeys } from "./keys"

describe("intake query keys", () => {
  test("the list sits under the root, so invalidating `all` reaches it", () => {
    expect(intakeKeys.list().slice(0, intakeKeys.all.length)).toEqual([...intakeKeys.all])
  })
  test("the root is its own feature", () => {
    expect(intakeKeys.all[0]).toBe("intakes")
  })
})
