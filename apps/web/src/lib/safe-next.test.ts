import { describe, expect, test } from "bun:test"

import { afterSignIn, safeNext } from "./safe-next"

const none = { parent: false, student: false, lecturer: false, admin: false }

describe("afterSignIn", () => {
  test("goes back to a portal page the visitor asked for", () => {
    expect(afterSignIn("/portal/parent/billing", { ...none, parent: true })).toBe("/portal/parent/billing")
  })
  test("otherwise goes to the first portal the account has: parent, then student, then lecturer", () => {
    expect(afterSignIn(null, { ...none, parent: true, student: true })).toBe("/portal/parent")
    expect(afterSignIn(null, { ...none, student: true, lecturer: true })).toBe("/portal/student")
    expect(afterSignIn(null, { ...none, lecturer: true })).toBe("/portal/lecturer")
  })
  test("is null for an account with no portal here (staff only)", () => {
    expect(afterSignIn(null, { ...none, admin: true })).toBeNull()
  })
  test("never leaves the portal or the site", () => {
    const p = { ...none, parent: true }
    for (const next of ["/admin", "/", "//evil.example", "/\\evil.example", "https://evil.example", "/\t/evil.example"]) expect(afterSignIn(next, p)).toBe("/portal/parent")
    expect(safeNext("//x")).toBe("/")
  })
})
