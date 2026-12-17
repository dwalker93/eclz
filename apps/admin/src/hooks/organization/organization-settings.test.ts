import { describe, expect, test } from "bun:test"

import {
  buildSave,
  enabledCount,
  isDirty,
  settingsActions,
  settingsView,
  timeZoneOptions,
  toForm,
  validateForm,
  type SettingsForm,
} from "./organization-settings"
import type { OrganizationRow } from "./types"

const MODULES = ["sms", "email", "fee_exceptions"] as const
const org: OrganizationRow = {
  id: "o1",
  name: "Academy",
  type: "institution",
  currency: "LKR",
  timezone: "Asia/Colombo",
  guardianRequiredBelowAge: 16,
  overdueGraceDays: 7,
  overdueAction: "notify",
  discountCommissionBasis: "paid",
  enabledModules: { fee_exceptions: true },
  signingKeyConfigured: true,
  canUpdate: true,
}
const form = (patch: Partial<SettingsForm> = {}): SettingsForm => ({ ...toForm(org, MODULES), ...patch })

describe("the form from the loaded settings", () => {
  test("numbers become text, and every listed module has a switch that is on only when the organization has it on", () => {
    const f = toForm(org, MODULES)
    expect([f.name, f.guardianRequiredBelowAge, f.overdueGraceDays, f.timezone]).toEqual(["Academy", "16", "7", "Asia/Colombo"])
    expect(f.enabledModules).toEqual({ sms: false, email: false, fee_exceptions: true })
    expect(toForm({ ...org, enabledModules: { sms: undefined, email: false } }, MODULES).enabledModules.sms).toBe(false)
  })
  test("the module count counts the switches that are on", () => {
    expect(enabledCount(form(), MODULES)).toBe(1)
    expect(enabledCount(form({ enabledModules: { sms: true, email: true, fee_exceptions: true } }), MODULES)).toBe(3)
  })
})

describe("what is wrong with the form", () => {
  test("a valid form has no errors, and the bounds are inclusive", () => {
    expect(validateForm(form())).toEqual({})
    expect(validateForm(form({ guardianRequiredBelowAge: "0", overdueGraceDays: "0" }))).toEqual({})
    expect(validateForm(form({ guardianRequiredBelowAge: "25", overdueGraceDays: "365", name: "x".repeat(120) }))).toEqual({})
  })
  test("the name must be 1 to 120 characters after trimming", () => {
    expect(validateForm(form({ name: "   " })).name).toBeDefined()
    expect(validateForm(form({ name: "x".repeat(121) })).name).toBeDefined()
    expect(validateForm(form({ name: "  ok  " })).name).toBeUndefined()
  })
  test("the guardian age and grace days must be whole numbers inside their bounds", () => {
    for (const bad of ["", " ", "-1", "26", "1.5", "abc", "1e1"]) expect(validateForm(form({ guardianRequiredBelowAge: bad })).guardianRequiredBelowAge).toBeDefined()
    for (const bad of ["", "-1", "366", "2.5", "x"]) expect(validateForm(form({ overdueGraceDays: bad })).overdueGraceDays).toBeDefined()
    expect(validateForm(form({ guardianRequiredBelowAge: " 14 " })).guardianRequiredBelowAge).toBeUndefined()
  })
  test("the time zone must be a name the runtime knows", () => {
    expect(validateForm(form({ timezone: "" })).timezone).toBeDefined()
    expect(validateForm(form({ timezone: "Mars/Olympus" })).timezone).toBeDefined()
    expect(validateForm(form({ timezone: "Pacific/Pago_Pago" })).timezone).toBeUndefined()
  })
})

describe("whether the form changed", () => {
  test("an untouched form is clean; a spaced name or a leading zero is not a change; a real change is", () => {
    expect(isDirty(form(), org, MODULES)).toBe(false)
    expect(isDirty(form({ name: " Academy " }), org, MODULES)).toBe(false)
    expect(isDirty(form({ guardianRequiredBelowAge: "016" }), org, MODULES)).toBe(false)
    expect(isDirty(form({ name: "Other" }), org, MODULES)).toBe(true)
    expect(isDirty(form({ enabledModules: { sms: true, email: false, fee_exceptions: true } }), org, MODULES)).toBe(true)
    expect(isDirty(form({ overdueAction: "none" }), org, MODULES)).toBe(true)
  })
})

describe("the save body", () => {
  test("nothing changed, or an invalid form, sends nothing", () => {
    expect(buildSave(form(), org, MODULES)).toBeNull()
    expect(buildSave(form({ name: " Academy " }), org, MODULES)).toBeNull()
    expect(buildSave(form({ name: "New", guardianRequiredBelowAge: "99" }), org, MODULES)).toBeNull()
  })
  test("only the changed fields go, numbers as numbers, the name trimmed, each with the value the form started from", () => {
    const body = buildSave(form({ name: " New ", guardianRequiredBelowAge: "14", overdueGraceDays: "10", overdueAction: "restrict", discountCommissionBasis: "list", timezone: "Asia/Dubai" }), org, MODULES)
    expect(body).toEqual({
      changes: { name: "New", timezone: "Asia/Dubai", guardianRequiredBelowAge: 14, overdueGraceDays: 10, overdueAction: "restrict", discountCommissionBasis: "list" },
      expected: { name: "Academy", timezone: "Asia/Colombo", guardianRequiredBelowAge: 16, overdueGraceDays: 7, overdueAction: "notify", discountCommissionBasis: "paid" },
    })
    expect(Object.keys(buildSave(form({ overdueGraceDays: "8" }), org, MODULES)!.changes)).toEqual(["overdueGraceDays"])
  })
  test("only the switches that moved go, with their earlier state", () => {
    const body = buildSave(form({ enabledModules: { sms: true, email: false, fee_exceptions: false } }), org, MODULES)
    expect(body).toEqual({
      changes: { enabledModules: { sms: true, fee_exceptions: false } },
      expected: { enabledModules: { sms: false, fee_exceptions: true } },
    })
  })
  test("`expected` comes from the settings the form started from, not from anything loaded since", () => {
    const started = { ...org, overdueGraceDays: 7 }
    const body = buildSave(form({ overdueGraceDays: "9" }), started, MODULES)
    expect(body!.expected).toEqual({ overdueGraceDays: 7 })
  })
})

describe("the time zones offered", () => {
  test("includes the common zones and always the current one", () => {
    const values = timeZoneOptions("Asia/Colombo").map((o) => o.value)
    expect(values).toContain("Asia/Colombo")
    expect(values).toContain("Pacific/Pago_Pago")
    expect(timeZoneOptions("Odd/Zone")[0]!.value).toBe("Odd/Zone")
  })
})

describe("settingsView", () => {
  test("loading until the first answer; a first failure blocks", () => {
    expect(settingsView({ isPending: true, isError: false, hasData: false })).toBe("loading")
    expect(settingsView({ isPending: false, isError: true, hasData: false, status: 500 })).toBe("blocked")
    expect(settingsView({ isPending: false, isError: true, hasData: false })).toBe("blocked")
  })
  test("a failed refresh with settings in hand keeps the form and shows the error beside it", () => {
    expect(settingsView({ isPending: false, isError: false, hasData: true })).toBe("form")
    expect(settingsView({ isPending: false, isError: true, hasData: true, status: 500 })).toBe("form_with_error")
    expect(settingsView({ isPending: false, isError: true, hasData: true })).toBe("form_with_error")
    expect(settingsView({ isPending: false, isError: true, hasData: true, status: 409 })).toBe("form_with_error")
  })
  test("a refusal blocks even with settings in hand", () => {
    expect(settingsView({ isPending: false, isError: true, hasData: true, status: 401 })).toBe("blocked")
    expect(settingsView({ isPending: false, isError: true, hasData: true, status: 403 })).toBe("blocked")
  })
})

describe("settingsActions", () => {
  const idle = { dirty: true, saving: false, reloading: false }
  test("at rest, edits can be saved, reset or thrown away by a reload", () => {
    expect(settingsActions(idle)).toEqual({ canSave: true, canReset: true, canReload: true, locked: false })
  })
  test("nothing to save or reset without edits, but a reload is still allowed", () => {
    const a = settingsActions({ ...idle, dirty: false })
    expect(a.canSave).toBe(false)
    expect(a.canReset).toBe(false)
    expect(a.canReload).toBe(true)
  })
  test("while a save runs: no second save, no reset, no reload, and the fields stay as sent", () => {
    expect(settingsActions({ ...idle, saving: true })).toEqual({ canSave: false, canReset: false, canReload: false, locked: true })
  })
  test("while a reload runs: no save, no reset, no second reload, and the fields stay put", () => {
    expect(settingsActions({ ...idle, reloading: true })).toEqual({ canSave: false, canReset: false, canReload: false, locked: true })
  })
})
