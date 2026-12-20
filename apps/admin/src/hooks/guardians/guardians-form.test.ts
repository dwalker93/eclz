import { describe, expect, test } from "bun:test"

import { editStateOf, parseGuardianEdit } from "./guardians-form"

const original = { id: "g", fullName: "Anula Perera", phone: "94771110001", address: "Colombo 5", nic: "905551234V", email: "anula@example.com", portalEnabled: true, createdAt: "2027-01-01T00:00:00Z" }
const same = editStateOf(original)

describe("parseGuardianEdit", () => {
  test("nothing changed is an empty change", () => {
    expect(parseGuardianEdit(same, original)).toEqual({ ok: true, change: {} })
  })
  test("only changed fields are sent, tidied", () => {
    expect(parseGuardianEdit({ ...same, fullName: "  Anula   P. Perera " }, original)).toEqual({ ok: true, change: { fullName: "Anula P. Perera" } })
    expect(parseGuardianEdit({ ...same, address: "Kandy" }, original)).toEqual({ ok: true, change: { address: "Kandy" } })
    expect(parseGuardianEdit({ ...same, nic: "  200012345678 " }, original)).toEqual({ ok: true, change: { nic: "200012345678" } })
    expect(parseGuardianEdit({ ...same, email: " Anula@Example.COM " }, original)).toEqual({ ok: true, change: {} })
    expect(parseGuardianEdit({ ...same, email: "new@example.com" }, original)).toEqual({ ok: true, change: { email: "new@example.com" } })
  })
  test("an emptied optional field is sent as null; an empty one stays unchanged", () => {
    expect(parseGuardianEdit({ ...same, address: "", nic: "", email: "" }, original)).toEqual({ ok: true, change: { address: null, nic: null, email: null } })
    const bare = { ...original, address: null, nic: null, email: null }
    expect(parseGuardianEdit(editStateOf(bare), bare)).toEqual({ ok: true, change: {} })
  })
  test("each field is checked", () => {
    expect(parseGuardianEdit({ ...same, fullName: "   " }, original)).toEqual({ ok: false, errors: { fullName: "Enter the name." } })
    expect(parseGuardianEdit({ ...same, fullName: "x".repeat(201) }, original)).toEqual({ ok: false, errors: { fullName: "At most 200 characters." } })
    expect(parseGuardianEdit({ ...same, address: "x".repeat(301) }, original)).toEqual({ ok: false, errors: { address: "At most 300 characters." } })
    expect(parseGuardianEdit({ ...same, nic: "x".repeat(21) }, original)).toEqual({ ok: false, errors: { nic: "At most 20 characters." } })
    expect(parseGuardianEdit({ ...same, email: "not-an-email" }, original)).toEqual({ ok: false, errors: { email: "Enter a valid email address." } })
    expect(parseGuardianEdit({ ...same, email: `${"x".repeat(250)}@a.co` }, original)).toEqual({ ok: false, errors: { email: "At most 254 characters." } })
    const r = parseGuardianEdit({ fullName: "", address: "x".repeat(301), nic: "", email: "bad" }, original)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["address", "email", "fullName"])
  })
})
