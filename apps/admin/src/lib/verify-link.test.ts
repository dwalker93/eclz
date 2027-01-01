import { describe, expect, test } from "bun:test"

import { verifyLink } from "./verify-link"

describe("the receipt check link", () => {
  test("is built on the portal's origin", () => {
    expect(verifyLink("https://portal.example.lk/", "abc")).toBe("https://portal.example.lk/verify/abc")
    expect(verifyLink("https://portal.example.lk/sign-in", "a b")).toBe("https://portal.example.lk/verify/a%20b")
  })

  test("is left out when the address is missing or unusable", () => {
    for (const bad of [undefined, "", "portal.example.lk", "javascript:alert(1)"]) expect(verifyLink(bad, "abc")).toBeNull()
  })
})
