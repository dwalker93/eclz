import { describe, expect, test } from "bun:test"

import { judgeAccount } from "./account-guard"

describe("judgeAccount", () => {
  test("the first answer is remembered, whoever it is", () => {
    expect(judgeAccount(null, { kind: "user", userId: "u1" })).toBe("remember")
  })
  test("the same account keeps the cache", () => {
    expect(judgeAccount("u1", { kind: "user", userId: "u1" })).toBe("keep")
  })
  test("another account, or no session any more, restarts the tab", () => {
    expect(judgeAccount("u1", { kind: "user", userId: "u2" })).toBe("restart")
    expect(judgeAccount("u1", { kind: "signed-out" })).toBe("restart")
  })
  test("a check that could not be made changes nothing", () => {
    expect(judgeAccount("u1", { kind: "unknown" })).toBe("keep")
    expect(judgeAccount(null, { kind: "unknown" })).toBe("keep")
  })
  test("before anything is known, a signed-out answer does not restart (the sign-in redirect handles it)", () => {
    expect(judgeAccount(null, { kind: "signed-out" })).toBe("keep")
  })
})
