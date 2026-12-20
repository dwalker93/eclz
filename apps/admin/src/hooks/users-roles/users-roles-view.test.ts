import { describe, expect, test } from "bun:test"

import {
  ALL,
  USER_PAGE_SIZE,
  areaLabel,
  assignableRoles,
  assignmentBranch,
  canResetMfa,
  canToggleStatus,
  groupPermissions,
  hasActiveFilters,
  holdersText,
  permissionArea,
  roleCountText,
  usersQuery,
} from "./users-roles-view"

const params = { page: 0, search: "", status: ALL, kind: ALL }

describe("usersQuery", () => {
  test("a page is 20 rows, and the offset follows the page", () => {
    expect(USER_PAGE_SIZE).toBe(20)
    expect(usersQuery(params).toString()).toBe("limit=20&offset=0")
    expect(usersQuery({ ...params, page: 3 }).get("offset")).toBe("60")
    expect(usersQuery({ ...params, page: -2 }).get("offset")).toBe("0")
  })
  test("'all' and empty filters are left out, others are sent", () => {
    const qs = usersQuery({ page: 0, search: "  chamari ", status: "disabled", kind: "staff" })
    expect([qs.get("q"), qs.get("status"), qs.get("kind")]).toEqual(["chamari", "disabled", "staff"])
    expect(usersQuery({ ...params, status: "" }).has("status")).toBe(false)
    expect(usersQuery({ ...params, search: "   " }).has("q")).toBe(false)
  })
  test("a search is cut at 100 characters, as the server allows", () => {
    expect(usersQuery({ ...params, search: "x".repeat(150) }).get("q")).toHaveLength(100)
  })
  test("hasActiveFilters sees a search, a status or a kind, not 'all'", () => {
    expect(hasActiveFilters(params)).toBe(false)
    expect(hasActiveFilters({ ...params, search: " " })).toBe(false)
    expect(hasActiveFilters({ ...params, search: "a" })).toBe(true)
    expect(hasActiveFilters({ ...params, status: "active" })).toBe(true)
    expect(hasActiveFilters({ ...params, kind: "guardian" })).toBe(true)
  })
})

describe("wording", () => {
  test("assignments, role counts and holders", () => {
    expect(assignmentBranch({ branchId: null, branchName: null })).toBe("All branches")
    expect(assignmentBranch({ branchId: "b", branchName: "Kandy" })).toBe("Kandy")
    expect(assignmentBranch({ branchId: "b", branchName: "" })).toBe("A branch")
    expect([roleCountText(0), roleCountText(1), roleCountText(3)]).toEqual(["No roles", "1 role", "3 roles"])
    expect([holdersText(0), holdersText(1), holdersText(4)]).toEqual(["Nobody holds it", "1 user", "4 users"])
  })
})

describe("permission groups", () => {
  test("a code belongs to the area before its dot", () => {
    expect(permissionArea("payments.verify")).toBe("payments")
    expect(permissionArea("plain")).toBe("plain")
    expect(areaLabel("roles")).toBe("Roles")
    expect(areaLabel("fee_exceptions")).toBe("Fee exceptions")
    expect(areaLabel("")).toBe("Other")
  })
  test("groups are in order of area and of code", () => {
    const g = groupPermissions([{ code: "students.read" }, { code: "attendance.mark" }, { code: "students.create" }, { code: "attendance.read" }])
    expect(g.map((x) => [x.area, x.permissions.map((p) => p.code)])).toEqual([
      ["attendance", ["attendance.mark", "attendance.read"]],
      ["students", ["students.create", "students.read"]],
    ])
    expect(groupPermissions([])).toEqual([])
  })
})

describe("what a row may do", () => {
  const row = { id: "AAA-1", status: "active" as const, twoFactorEnabled: true }
  test("only a root administrator resets two-step sign-in, never on their own row, and only where there is one", () => {
    expect(canResetMfa(row, { userId: "bbb", isRoot: true })).toBe(true)
    expect(canResetMfa(row, { userId: "bbb", isRoot: false })).toBe(false)
    expect(canResetMfa(row, { userId: "aaa-1", isRoot: true })).toBe(false)
    expect(canResetMfa(row, { userId: null, isRoot: true })).toBe(false)
    expect(canResetMfa({ ...row, twoFactorEnabled: false }, { userId: "bbb", isRoot: true })).toBe(false)
  })
  test("your own account cannot be disabled, but can be enabled and others can be disabled", () => {
    expect(canToggleStatus(row, { userId: "aaa-1" })).toBe(false)
    expect(canToggleStatus(row, { userId: "bbb" })).toBe(true)
    expect(canToggleStatus({ ...row, status: "disabled" }, { userId: "aaa-1" })).toBe(true)
    expect(canToggleStatus(row, { userId: null })).toBe(true)
  })
  test("the lecturer role is offered only to a user with a lecturer record", () => {
    const roles = [{ name: "lecturer" }, { name: "payment_handler" }]
    expect(assignableRoles(roles, false).map((r) => r.name)).toEqual(["payment_handler"])
    expect(assignableRoles(roles, true).map((r) => r.name)).toEqual(["lecturer", "payment_handler"])
  })
})
