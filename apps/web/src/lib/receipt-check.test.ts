import { describe, expect, test } from "bun:test"

import { codeFrom, verifyPath } from "./receipt-check"

describe("reading a typed code", () => {
  test("takes the code, with stray spaces and line breaks removed", () => {
    expect(codeFrom("  abc_DEF-123 \n 456 ")).toBe("abc_DEF-123456")
  })

  test("takes the code out of a pasted link", () => {
    expect(codeFrom("https://portal.example.lk/verify/abc123?x=1")).toBe("abc123")
    expect(codeFrom(`https://portal.example.lk${verifyPath("abc123")}`)).toBe("abc123")
  })

  test("refuses what cannot be a code", () => {
    for (const bad of ["", "   ", "../admin", "a/b", "hello!"]) expect(codeFrom(bad)).toBeNull()
  })
})
