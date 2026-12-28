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
  test("keeps the query string and fragment of a portal page", () => {
    expect(afterSignIn("/portal/parent/billing?month=2026-11#top", { ...none, parent: true })).toBe("/portal/parent/billing?month=2026-11#top")
  })
  test("an account with no portal here gets null even for a portal page it asked for", () => {
    expect(afterSignIn("/portal/parent/billing", none)).toBeNull()
    expect(afterSignIn("/portal/parent/billing", { ...none, admin: true })).toBeNull()
  })
  test("a path that climbs out of the portal once resolved goes to the account's own portal", () => {
    const p = { ...none, student: true }
    for (const next of ["/portal/../admin", "/portal/%2e%2e/admin", "/portal/%2E%2E/admin/users", "/portal/student/../../admin", "/portal/./../", "/portal/.."]) {
      expect(afterSignIn(next, p)).toBe("/portal/student")
    }
  })
  test("a path that only looks like it leaves the portal but resolves inside it is kept, in its resolved form", () => {
    expect(afterSignIn("/portal/parent/../parent/exams?x=1", { ...none, parent: true })).toBe("/portal/parent/exams?x=1")
    expect(afterSignIn("/portal/./parent//billing", { ...none, parent: true })).toBe("/portal/parent//billing")
  })
  test("never leaves the portal or the site", () => {
    const p = { ...none, parent: true }
    for (const next of ["/admin", "/", "//evil.example", "/\\evil.example", "https://evil.example", "/\t/evil.example"]) expect(afterSignIn(next, p)).toBe("/portal/parent")
    expect(safeNext("//x")).toBe("/")
  })

  test("a receipt asked for before signing in is returned to, with its parameters; nothing that only looks like it is", () => {
    const p = { ...none, parent: true }
    expect(afterSignIn("/receipt?id=abc&child=def", p)).toBe("/receipt?id=abc&child=def")
    for (const next of ["/receipts", "/receipt/../admin", "/receiptx?id=1", "//receipt"]) expect(afterSignIn(next, p)).toBe("/portal/parent")
  })
})
