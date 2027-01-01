/**
 * Changing the organization's settings: who may, which fields, what is refused (locked, unknown, invalid, unchanged, stale, time zone once billed),
 * and the audit row it leaves. Reading is covered in organization.test.ts.
 */
import { afterAll, describe, test } from "bun:test"
import { createAccessControlService, createOrganizationService } from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { db, q, id, close } = await createScenarioDb({ dateOnly: true })
afterAll(async () => {
  await close()
})

const acl = createAccessControlService(db)
const svc = createOrganizationService(db)
const newUser = () => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [`u${Math.random().toString(36).slice(2)}@example.com`])
const root = await newUser()
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root })
const home = String((await q(`SELECT id FROM branch WHERE is_default`))[0]!.id)
const counselor = await newUser()
await acl.assignRole({ userId: counselor, roleName: "student_counselor", branchId: home, actor: root })

const row = async () => (await q(`SELECT * FROM organization`))[0] as Record<string, unknown>
const audits = async () => await q(`SELECT * FROM audit_log WHERE action = 'organization.update' ORDER BY created_at, id`)
const reset = () =>
  q(`UPDATE organization SET name = 'Academy', timezone = 'Asia/Colombo', guardian_required_below_age = 16, overdue_grace_days = 7,
       overdue_action = 'notify', discount_commission_basis = 'paid', enabled_modules = '{"fee_exceptions": true}'::jsonb`)
await reset()
const save = (changes: Record<string, unknown>, expected: Record<string, unknown>, actor = root) => svc.update({ actor, changes, expected })

describe("who may change the settings", () => {
  test("a root administrator may; a branch staff member, a user with no role and a disabled root are refused and nothing changes", async () => {
    await save({ guardianRequiredBelowAge: 14 }, { guardianRequiredBelowAge: 16 })
    eq((await row()).guardian_required_below_age, 14)
    await reset()
    await fails("forbidden", () => save({ guardianRequiredBelowAge: 14 }, { guardianRequiredBelowAge: 16 }, counselor))
    await fails("forbidden", async () => save({ guardianRequiredBelowAge: 14 }, { guardianRequiredBelowAge: 16 }, await newUser()))
    const gone = await newUser()
    await acl.assignRole({ userId: gone, roleName: "root_admin", actor: root })
    await q(`UPDATE "user" SET status = 'disabled' WHERE id = $1`, [gone])
    await fails("forbidden", () => save({ guardianRequiredBelowAge: 14 }, { guardianRequiredBelowAge: 16 }, gone))
    eq((await row()).guardian_required_below_age, 16)
  })

  test("the saved answer says the caller may change the settings", async () => {
    await reset()
    eq((await save({ overdueGraceDays: 6 }, { overdueGraceDays: 7 })).canUpdate, true)
    await reset()
  })

  test("the permission is granted to the root_admin role and to no other built-in role", async () => {
    const roles = await q(
      `SELECT r.name FROM role r JOIN role_permission rp ON rp.role_id = r.id JOIN permission p ON p.id = rp.permission_id WHERE p.code = 'organization.update' ORDER BY r.name`,
    )
    eq(roles.map((r) => r.name), ["root_admin"])
  })
})
