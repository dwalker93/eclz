/**
 * Changing the organization's settings: who may, which fields, what is refused (locked, unknown, invalid, unchanged, stale, time zone once billed),
 * and the audit row it leaves. Reading is covered in organization.test.ts.
 */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { afterAll, describe, test } from "bun:test"
import { createAccessControlService, createOrganizationService } from "../src"
import { eq, fails } from "./helpers"
import { createScenarioDb } from "./setup"

const { pg, db, q, id, close } = await createScenarioDb({ dateOnly: true })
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

describe("migration 0005", () => {
  test("adds the permission and gives it to root_admin only, on a database that has neither, and running it again changes nothing", async () => {
    const sqlText = readFileSync(resolve(import.meta.dir, "../../db/drizzle/0005_organization_update_permission.sql"), "utf8")
    await q(`DELETE FROM permission WHERE code = 'organization.update'`)
    eq((await q(`SELECT 1 FROM permission WHERE code = 'organization.update'`)).length, 0)
    await pg.exec(sqlText)
    await pg.exec(sqlText)
    const holders = await q(
      `SELECT r.name FROM role r JOIN role_permission rp ON rp.role_id = r.id JOIN permission p ON p.id = rp.permission_id WHERE p.code = 'organization.update' ORDER BY r.name`,
    )
    eq(holders.map((r) => r.name), ["root_admin"])
    eq((await q(`SELECT 1 FROM permission WHERE code = 'organization.update'`)).length, 1)
    // the root administrator can save again
    await reset()
    eq((await save({ overdueGraceDays: 8 }, { overdueGraceDays: 7 })).overdueGraceDays, 8)
    await reset()
  })
})

describe("what may change", () => {
  test("each editable field changes, trimmed where text, and the others stay", async () => {
    await reset()
    const o = await save(
      {
        name: "  New Academy  ",
        guardianRequiredBelowAge: 18,
        overdueGraceDays: 10,
        overdueAction: "restrict",
        discountCommissionBasis: "list",
        timezone: "Asia/Dubai",
      },
      { name: "Academy", guardianRequiredBelowAge: 16, overdueGraceDays: 7, overdueAction: "notify", discountCommissionBasis: "paid", timezone: "Asia/Colombo" },
    )
    eq(
      [o.name, o.guardianRequiredBelowAge, o.overdueGraceDays, o.overdueAction, o.discountCommissionBasis, o.timezone],
      ["New Academy", 18, 10, "restrict", "list", "Asia/Dubai"],
    )
    eq(o.currency, "LKR")
  })

  test("module switches change only the ones sent, and a module not mentioned keeps its switch", async () => {
    await reset()
    const both = await save({ enabledModules: { qr_attendance: true, fee_exceptions: false } }, { enabledModules: { qr_attendance: false, fee_exceptions: true } })
    eq(both.enabledModules.fee_exceptions, false)
    eq(both.enabledModules.qr_attendance, true)
    // fee_exceptions is on and not mentioned: it stays on
    await reset()
    const one = await save({ enabledModules: { sms: true } }, { enabledModules: { sms: false } })
    eq(one.enabledModules.fee_exceptions, true)
    eq(one.enabledModules.sms, true)
    eq(Object.keys(one.enabledModules).sort(), ["fee_exceptions", "sms"])
  })

  test("a locked field is refused by name, even next to a valid change, and nothing is saved", async () => {
    await reset()
    const refusal = async (changes: Record<string, unknown>) => {
      try {
        await save(changes, { guardianRequiredBelowAge: 16 })
      } catch (e) {
        return (e as Error).message
      }
      return "saved"
    }
    for (const field of ["type", "currency", "signingKeyRef", "signingKeyConfigured", "id", "createdAt"])
      eq(await refusal({ guardianRequiredBelowAge: 15, [field]: "x" }), `The ${field} cannot be changed here.`)
    // an unknown name is refused as unknown, not as locked and not ignored
    eq(await refusal({ guardianRequiredBelowAge: 15, nonsense: 1 }), "Unknown setting: nonsense.")
    eq((await row()).guardian_required_below_age, 16)
    eq((await row()).currency, "LKR")
  })
})

describe("validation", () => {
  const bad = (changes: Record<string, unknown>) => fails("invalid_input", () => save(changes, { name: "Academy", guardianRequiredBelowAge: 16, overdueGraceDays: 7 }))
  test("the name is 1 to 120 characters after trimming", async () => {
    await reset()
    await bad({ name: "   " })
    await bad({ name: "x".repeat(121) })
    await bad({ name: 5 })
    eq((await save({ name: "x".repeat(120) }, { name: "Academy" })).name.length, 120)
  })
  test("the name cannot hold a NUL character, and is refused as invalid input rather than failing at the write", async () => {
    await reset()
    await bad({ name: "Ab\u0000c" })
    await bad({ name: "\u0000" })
    eq((await row()).name, "Academy")
    eq((await save({ name: "AB" }, { name: "Academy" })).name, "AB")
    await reset()
  })
  test("the guardian age is a whole number from 0 to 25", async () => {
    await reset()
    for (const v of [-1, 26, 1.5, "14", null, Number.NaN]) await bad({ guardianRequiredBelowAge: v })
    eq((await save({ guardianRequiredBelowAge: 25 }, { guardianRequiredBelowAge: 16 })).guardianRequiredBelowAge, 25)
    eq((await save({ guardianRequiredBelowAge: 0 }, { guardianRequiredBelowAge: 25 })).guardianRequiredBelowAge, 0)
  })
  test("the grace days are a whole number from 0 to 365", async () => {
    await reset()
    for (const v of [-1, 366, 2.5, "7"]) await bad({ overdueGraceDays: v })
    eq((await save({ overdueGraceDays: 365 }, { overdueGraceDays: 7 })).overdueGraceDays, 365)
    eq((await save({ overdueGraceDays: 0 }, { overdueGraceDays: 365 })).overdueGraceDays, 0)
  })
  test("the overdue action, the commission basis, the time zone and the modules must be known values", async () => {
    await reset()
    await bad({ overdueAction: "ignore" })
    await bad({ discountCommissionBasis: "net" })
    await bad({ timezone: "Mars/Olympus" })
    await bad({ timezone: "" })
    // a signed offset is not a zone name: Intl accepts it, but PostgreSQL reads the sign the other way round
    for (const offset of ["+05:30", "-08:00", "+0530", "-08"]) await bad({ timezone: offset })
    eq((await row()).timezone, "Asia/Colombo")
    eq((await save({ timezone: "UTC" }, { timezone: "Asia/Colombo" })).timezone, "UTC")
    await reset()
    await bad({ enabledModules: { telepathy: true } })
    await bad({ enabledModules: { sms: "yes" } })
    await bad({ enabledModules: [] })
    eq((await row()).overdue_action, "notify")
  })
  test("a change that changes nothing is refused and writes no audit row", async () => {
    await reset()
    const before = (await audits()).length
    await fails("invalid_input", () => save({ guardianRequiredBelowAge: 16 }, { guardianRequiredBelowAge: 16 }))
    await fails("invalid_input", () => save({ name: " Academy " }, { name: "Academy" }))
    await fails("invalid_input", () => save({ enabledModules: { fee_exceptions: true } }, { enabledModules: { fee_exceptions: true } }))
    await fails("invalid_input", () => save({}, {}))
    eq((await audits()).length, before)
  })
})

describe("a save made from an old copy", () => {
  test("is refused when a field it changes moved meanwhile, and saves when the fields it changes did not move", async () => {
    await reset()
    await q(`UPDATE organization SET overdue_grace_days = 9`)
    await fails("settings_changed", () => save({ overdueGraceDays: 12 }, { overdueGraceDays: 7 }))
    // the message names the setting the way a person reads it, not the field's code name
    const message = await save({ overdueGraceDays: 12 }, { overdueGraceDays: 7 }).then(() => "saved", (e: Error) => e.message)
    eq(message, "The grace days was changed by someone else. Reload the settings and try again.")
    eq((await row()).overdue_grace_days, 9)
    // another field moved, this one did not: fine
    const o = await save({ guardianRequiredBelowAge: 15 }, { guardianRequiredBelowAge: 16 })
    eq(o.guardianRequiredBelowAge, 15)
    await fails("settings_changed", () => save({ name: "Other" }, { name: "Stale name" }))
    await fails("settings_changed", () => save({ name: "Other" }, {}))
    await q(`UPDATE organization SET enabled_modules = '{"fee_exceptions": true, "sms": true}'::jsonb`)
    // sent as loaded (off) it is not an edit, so the stored value is not consulted: nothing to change
    await fails("invalid_input", () => save({ enabledModules: { sms: false } }, { enabledModules: { sms: false } }))
    await fails("settings_changed", () => save({ enabledModules: { sms: false } }, {}))
  })

  test("a field edited from an old copy is refused even when the stored value now equals the requested one", async () => {
    await reset()
    // someone else already saved 12; this save asked for 12 from a copy that said 7
    await q(`UPDATE organization SET overdue_grace_days = 12, name = 'Other', timezone = 'UTC', overdue_action = 'restrict'`)
    const before = (await audits()).length
    await fails("settings_changed", () => save({ overdueGraceDays: 12 }, { overdueGraceDays: 7 }))
    await fails("settings_changed", () => save({ name: "Other" }, { name: "Academy" }))
    await fails("settings_changed", () => save({ timezone: "UTC" }, { timezone: "Asia/Colombo" }))
    await fails("settings_changed", () => save({ overdueAction: "restrict" }, { overdueAction: "notify" }))
    await q(`UPDATE organization SET enabled_modules = '{"fee_exceptions": true, "sms": true}'::jsonb`)
    await fails("settings_changed", () => save({ enabledModules: { sms: true } }, { enabledModules: { sms: false } }))
    eq((await audits()).length, before)
    await reset()
  })

  test("a field the caller did not edit is not checked against the stored value, and a save that edits nothing else changes nothing", async () => {
    await reset()
    await q(`UPDATE organization SET overdue_grace_days = 9`)
    // grace days is sent as loaded (7) and unedited; the guardian age is the real edit
    const o = await save({ overdueGraceDays: 7, guardianRequiredBelowAge: 15 }, { overdueGraceDays: 7, guardianRequiredBelowAge: 16 })
    eq([o.guardianRequiredBelowAge, o.overdueGraceDays], [15, 9])
    // only the unedited field: nothing to change, not a stale refusal
    await fails("invalid_input", () => save({ overdueGraceDays: 7 }, { overdueGraceDays: 7 }))
    await reset()
  })

  test("a switch the caller's loaded map leaves out was off; a missing or malformed map is refused", async () => {
    await reset()
    // fee_exceptions is on; qr_attendance is off and absent from the stored map
    const turned = await save({ enabledModules: { qr_attendance: true } }, { enabledModules: {} })
    eq(turned.enabledModules.qr_attendance, true)
    await reset()
    for (const loaded of [undefined, null, [], "off", 5]) {
      await fails("settings_changed", () => save({ enabledModules: { qr_attendance: true } }, { enabledModules: loaded }))
    }
    await fails("settings_changed", () => save({ enabledModules: { qr_attendance: true } }, { enabledModules: { qr_attendance: "no" } }))
    // a loaded map that says on for a switch that is off is a stale copy
    await fails("settings_changed", () => save({ enabledModules: { qr_attendance: false } }, { enabledModules: { qr_attendance: true } }))
    // a loaded map that omits a switch says it was off, so asking for off is no edit (the stored switch is not consulted), and asking for on is stale
    await fails("invalid_input", () => save({ enabledModules: { fee_exceptions: false } }, { enabledModules: {} }))
    await fails("settings_changed", () => save({ enabledModules: { fee_exceptions: true } }, { enabledModules: {} }))
    eq((await row()).enabled_modules, { fee_exceptions: true })
    await reset()
  })
})

describe("the time zone", () => {
  test("changes on a deployment with nothing billed, and is refused once any invoice item exists, the same zone being no change at all", async () => {
    await reset()
    const o = await save({ timezone: "Pacific/Pago_Pago" }, { timezone: "Asia/Colombo" })
    eq(o.timezone, "Pacific/Pago_Pago")
    const st = await id(`INSERT INTO student (student_no, full_name, date_of_birth) VALUES ('Z1','Z One','2014-05-01')`)
    const inv = await id(`INSERT INTO invoice (student_id, branch_id, due_date, subtotal, total) VALUES ($1,$2,CURRENT_DATE + 7,1000,1000)`, [st, home])
    await q(`INSERT INTO invoice_item (invoice_id, kind, amount) VALUES ($1,'adjustment',1000)`, [inv])
    await fails("timezone_locked", () => save({ timezone: "Asia/Colombo" }, { timezone: "Pacific/Pago_Pago" }))
    eq((await row()).timezone, "Pacific/Pago_Pago")
    // not a change: the same zone, even with items present, is "nothing to change", not a lock
    await fails("invalid_input", () => save({ timezone: "Pacific/Pago_Pago" }, { timezone: "Pacific/Pago_Pago" }))
    // other settings still change once billed
    eq((await save({ overdueGraceDays: 3 }, { overdueGraceDays: 7 })).overdueGraceDays, 3)
    await q(`DELETE FROM invoice_item`)
    await q(`DELETE FROM invoice`)
  })
})

describe("the audit row", () => {
  test("one row per save holds the before and after of the changed fields only, with the actor, and never the signing key", async () => {
    await reset()
    await q(`UPDATE organization SET signing_key_ref = 'secret-ref-123'`)
    const start = (await audits()).length
    await save(
      { overdueAction: "none", enabledModules: { sms: true, fee_exceptions: true }, guardianRequiredBelowAge: 16 },
      { overdueAction: "notify", enabledModules: { sms: false, fee_exceptions: true }, guardianRequiredBelowAge: 16 },
    )
    const rows = await audits()
    eq(rows.length, start + 1)
    const r = rows[rows.length - 1]!
    eq([r.actor_user_id, r.entity_type], [root, "organization"])
    eq(r.before_data, { overdueAction: "notify", enabledModules: { sms: false } })
    eq(r.after_data, { overdueAction: "none", enabledModules: { sms: true } })
    eq(JSON.stringify(rows).includes("secret-ref-123"), false)
  })

  test("a refused save leaves no audit row and no change", async () => {
    await reset()
    const start = (await audits()).length
    await fails("invalid_input", () => save({ guardianRequiredBelowAge: 99 }, { guardianRequiredBelowAge: 16 }))
    await fails("forbidden", () => save({ guardianRequiredBelowAge: 15 }, { guardianRequiredBelowAge: 16 }, counselor))
    eq((await audits()).length, start)
    eq((await row()).guardian_required_below_age, 16)
  })

  test("the saved record never carries the signing key, only whether one is set", async () => {
    const o = await save({ overdueGraceDays: 4 }, { overdueGraceDays: 7 })
    eq(o.signingKeyConfigured, true)
    eq("signingKeyRef" in o, false)
    eq(JSON.stringify(o).includes("secret-ref-123"), false)
  })
})
