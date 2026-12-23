import { describe, expect, test } from "bun:test"

import { DESCRIPTION_MAX, PERMISSIONS_MAX, pickedRole, roleChanged, validateAssign, validateNewRole, validateRoleChange } from "./users-roles-form"
import { ALL_BRANCHES } from "./users-roles-view"

const draft = { name: "fee_clerk", description: "  Checks fees ", codes: ["payments.verify", "invoices.read", "invoices.read"] }

describe("validateNewRole", () => {
  test("a good draft becomes a body with a trimmed description and sorted, distinct codes", () => {
    const r = validateNewRole(draft, ["root_admin"])
    expect(r.errors).toBeNull()
    expect(r.body).toEqual({ name: "fee_clerk", description: "Checks fees", permissionCodes: ["invoices.read", "payments.verify"] })
  })
  test("a blank description is none", () => {
    expect(validateNewRole({ ...draft, description: "   " }, []).body?.description).toBeNull()
  })
  test("a bad name is refused with the rule", () => {
    for (const bad of ["", "A", "Fee Clerk", "fee-clerk", "1clerk", "x".repeat(51)]) expect(validateNewRole({ ...draft, name: bad }, []).errors?.name).toBeDefined()
    for (const ok of ["ab", "a1", "fee_clerk_2", "a".repeat(50)]) expect(validateNewRole({ ...draft, name: ok }, []).errors).toBeNull()
  })
  test("a name that is taken is refused, and the name is trimmed first", () => {
    expect(validateNewRole(draft, ["fee_clerk"]).errors?.name).toBe("A role with that name exists.")
    expect(validateNewRole({ ...draft, name: " fee_clerk " }, ["fee_clerk"]).errors?.name).toBeDefined()
    expect(validateNewRole({ ...draft, name: " fee_clerk " }, []).body?.name).toBe("fee_clerk")
  })
  test("permissions are needed, and the description is limited", () => {
    expect(validateNewRole({ ...draft, codes: [] }, []).errors?.codes).toBe("Choose at least one permission.")
    expect(validateNewRole({ ...draft, description: "x".repeat(DESCRIPTION_MAX + 1) }, []).errors?.description).toBeDefined()
    expect(validateNewRole({ ...draft, description: "x".repeat(DESCRIPTION_MAX) }, []).errors).toBeNull()
    expect(validateNewRole({ ...draft, codes: Array.from({ length: PERMISSIONS_MAX + 1 }, (_, i) => `a.c${i}`) }, []).errors?.codes).toBeDefined()
  })
  test("every problem is reported at once", () => {
    const e = validateNewRole({ name: "", description: "x".repeat(400), codes: [] }, []).errors!
    expect(Object.keys(e).sort()).toEqual(["codes", "description", "name"])
  })
})

describe("validateRoleChange and roleChanged", () => {
  test("a change carries the description and the codes, and refuses none", () => {
    expect(validateRoleChange({ description: "", codes: ["b.x", "a.x"] }).body).toEqual({ description: null, permissionCodes: ["a.x", "b.x"] })
    expect(validateRoleChange({ description: "d", codes: [] }).errors?.codes).toBeDefined()
  })
  const saved = { description: "Checks fees", permissionCodes: ["invoices.read", "payments.verify"] }
  test("the same description and permissions in any order are not a change", () => {
    expect(roleChanged(saved, { description: " Checks fees ", codes: ["payments.verify", "invoices.read"] })).toBe(false)
    expect(roleChanged({ description: null, permissionCodes: ["a.x"] }, { description: "  ", codes: ["a.x", "a.x"] })).toBe(false)
  })
  test("a different description or set of permissions is a change", () => {
    expect(roleChanged(saved, { description: "Other", codes: saved.permissionCodes })).toBe(true)
    expect(roleChanged(saved, { description: "Checks fees", codes: ["invoices.read"] })).toBe(true)
    expect(roleChanged(saved, { description: "Checks fees", codes: [...saved.permissionCodes, "a.x"] })).toBe(true)
    expect(roleChanged(saved, { description: "Checks fees", codes: ["invoices.read", "a.x"] })).toBe(true)
  })
  test("the saved permissions need not arrive in order", () => {
    expect(roleChanged({ description: null, permissionCodes: ["payments.verify", "invoices.read"] }, { description: "", codes: ["invoices.read", "payments.verify"] })).toBe(false)
  })
})

describe("validateAssign", () => {
  const held = [{ role: "student_counselor", branchId: "b1" }]
  test("a role for one branch, or for all branches, becomes a body", () => {
    expect(validateAssign({ roleName: "payment_handler", branch: "b2" }, "u1", held).body).toEqual({ userId: "u1", roleName: "payment_handler", branchId: "b2" })
    expect(validateAssign({ roleName: "payment_handler", branch: ALL_BRANCHES }, "u1", held).body?.branchId).toBeNull()
  })
  test("a role and a branch must be chosen", () => {
    expect(validateAssign({ roleName: "", branch: "" }, "u1", held).errors).toEqual({ roleName: "Choose a role.", branch: "Choose a branch, or all branches." })
  })
  test("the root administrator role is for all branches only", () => {
    expect(validateAssign({ roleName: "root_admin", branch: "b1" }, "u1", []).errors?.branch).toBeDefined()
    expect(validateAssign({ roleName: "root_admin", branch: ALL_BRANCHES }, "u1", []).errors).toBeNull()
  })
  test("a role the user already has in that place is refused, and in another place is fine", () => {
    expect(validateAssign({ roleName: "student_counselor", branch: "b1" }, "u1", held).errors?.roleName).toBeDefined()
    expect(validateAssign({ roleName: "student_counselor", branch: "b2" }, "u1", held).errors).toBeNull()
    expect(validateAssign({ roleName: "student_counselor", branch: ALL_BRANCHES }, "u1", held).errors).toBeNull()
    expect(validateAssign({ roleName: "student_counselor", branch: ALL_BRANCHES }, "u1", [{ role: "student_counselor", branchId: null }]).errors?.roleName).toBeDefined()
  })
})

describe("pickedRole", () => {
  const chosen = { id: "r1", name: "fee_clerk" }

  test("the role chosen stays chosen while it is on offer", () => {
    expect(pickedRole(chosen, [{ id: "r0", name: "other" }, { ...chosen }])).toEqual({ current: chosen, replaced: false })
    expect(pickedRole(null, [chosen])).toEqual({ current: null, replaced: false })
  })

  test("made again under the name, renamed or gone: it has to be chosen again", () => {
    for (const offered of [[{ id: "r2", name: "fee_clerk" }], [{ id: "r1", name: "cashier" }], []]) {
      expect(pickedRole(chosen, offered)).toEqual({ current: null, replaced: true })
    }
  })
})
