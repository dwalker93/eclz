import { describe, expect, test } from "bun:test"

import { canResetPassword, formatPhone, GUARDIAN_PAGE_SIZE, guardiansQuery, hasActiveFilters, loginText, resetBlockedReason, studentsText } from "./guardians-view"
import type { GuardiansParams } from "./types"

const base: GuardiansParams = { search: "", branch: "all", link: "all", login: "all", page: 0 }

describe("guardiansQuery", () => {
  test("a page of 20 and nothing else for the default", () => {
    expect(guardiansQuery(base).toString()).toBe("limit=20&offset=0")
  })
  test("the offset follows the page and never goes below zero", () => {
    expect(guardiansQuery({ ...base, page: 3 }).get("offset")).toBe(String(3 * GUARDIAN_PAGE_SIZE))
    expect(guardiansQuery({ ...base, page: -2 }).get("offset")).toBe("0")
  })
  test("search is trimmed and cut at 100 characters; filters are sent only when applied", () => {
    const q = guardiansQuery({ search: `  ${"x".repeat(120)}  `, branch: "b-1", link: "linked", login: "without", page: 0 })
    expect(q.get("q")).toBe("x".repeat(100))
    expect([q.get("branchId"), q.get("link"), q.get("login")]).toEqual(["b-1", "linked", "without"])
    expect(guardiansQuery({ ...base, search: "   " }).has("q")).toBe(false)
    expect(guardiansQuery(base).has("branchId")).toBe(false)
  })
})

describe("labels", () => {
  test("hasActiveFilters", () => {
    expect(hasActiveFilters(base)).toBe(false)
    expect(hasActiveFilters({ ...base, search: " a " })).toBe(true)
    expect(hasActiveFilters({ ...base, search: "   " })).toBe(false)
    for (const patch of [{ branch: "b" }, { link: "linked" }, { login: "with" }] as const) expect(hasActiveFilters({ ...base, ...patch })).toBe(true)
  })
  test("studentsText says how many and how many are out of sight", () => {
    expect(studentsText({ studentCount: 0, hiddenStudents: 0 })).toBe("No students")
    expect(studentsText({ studentCount: 1, hiddenStudents: 0 })).toBe("1 student")
    expect(studentsText({ studentCount: 3, hiddenStudents: 0 })).toBe("3 students")
    expect(studentsText({ studentCount: 2, hiddenStudents: 1 })).toBe("2 students (+1 elsewhere)")
    expect(studentsText({ studentCount: 0, hiddenStudents: 2 })).toBe("No students (+2 elsewhere)")
  })
  test("loginText", () => {
    expect(loginText({ hasLogin: false, portalEnabled: false })).toBe("No login")
    expect(loginText({ hasLogin: false, portalEnabled: true })).toBe("No login")
    expect(loginText({ hasLogin: true, portalEnabled: true })).toBe("Portal on")
    expect(loginText({ hasLogin: true, portalEnabled: false })).toBe("Portal off")
  })
  test("formatPhone", () => {
    expect(formatPhone("94771110001")).toBe("+94 77 111 0001")
    expect(formatPhone("0771110001")).toBe("0771110001")
    expect(formatPhone("")).toBe("No phone")
    expect(formatPhone(null)).toBe("No phone")
  })
  test("password reset needs an own login", () => {
    expect(canResetPassword({ hasLogin: true, sharedWithStaff: false })).toBe(true)
    expect(canResetPassword({ hasLogin: false, sharedWithStaff: false })).toBe(false)
    expect(canResetPassword({ hasLogin: true, sharedWithStaff: true })).toBe(false)
    expect(resetBlockedReason({ hasLogin: true, sharedWithStaff: false })).toBeNull()
    expect(resetBlockedReason({ hasLogin: false, sharedWithStaff: false })).toBe("This guardian has no login yet.")
    expect(resetBlockedReason({ hasLogin: true, sharedWithStaff: true })).toContain("Users & Roles")
  })
})
