import { describe, expect, test } from "bun:test"

import { studentKeys } from "./keys"

const startsWith = (key: readonly unknown[], prefix: readonly unknown[]) =>
  prefix.every((p, i) => JSON.stringify(key[i]) === JSON.stringify(p))

describe("student query keys", () => {
  test("everything is under one root, so invalidating `all` reaches every students query", () => {
    expect(
      startsWith(studentKeys.list({ search: "a", page: 2 }), studentKeys.all)
    ).toBe(true)
    expect(startsWith(studentKeys.detail("s1"), studentKeys.all)).toBe(true)
  })
  test("lists and details are separate branches: invalidating the lists leaves a detail alone, and the reverse", () => {
    expect(
      startsWith(studentKeys.list({ search: "", page: 0 }), studentKeys.lists())
    ).toBe(true)
    expect(startsWith(studentKeys.detail("s1"), studentKeys.lists())).toBe(
      false
    )
    expect(
      startsWith(
        studentKeys.list({ search: "", page: 0 }),
        studentKeys.details()
      )
    ).toBe(false)
  })
  test("each search, page and student has its own key", () => {
    expect(studentKeys.list({ search: "a", page: 0 })).not.toEqual(
      studentKeys.list({ search: "a", page: 1 })
    )
    expect(studentKeys.list({ search: "a", page: 0 })).not.toEqual(
      studentKeys.list({ search: "b", page: 0 })
    )
    expect(studentKeys.detail("s1")).not.toEqual(studentKeys.detail("s2"))
    expect(studentKeys.list({ search: "a", page: 0 })).toEqual(
      studentKeys.list({ search: "a", page: 0 })
    )
  })
})
