import { describe, expect, test } from "bun:test"

import { organizationKeys } from "./keys"

describe("organization query keys", () => {
  test("the settings sit under the root, so invalidating `all` reaches them", () => {
    expect(organizationKeys.settings().slice(0, organizationKeys.all.length)).toEqual([...organizationKeys.all])
  })
  test("the root is its own feature", () => {
    expect(organizationKeys.all[0]).toBe("organization")
  })
})
