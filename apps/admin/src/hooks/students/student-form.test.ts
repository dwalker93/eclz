import { describe, expect, test } from "bun:test"

import {
  emptyGuardianRow,
  emptyRegisterForm,
  parseGuardianEdit,
  parseGuardianLink,
  parsePhone,
  parseProfileEdit,
  parseRegisterForm,
  profileFormFrom,
  type RegisterFormState,
  phoneKey,
} from "./student-form"
import type { StudentDetail } from "./types"

const TODAY = "2026-12-07"
const base = (over: Partial<RegisterFormState> = {}): RegisterFormState => ({
  ...emptyRegisterForm("b1"),
  fullName: "  Nimal   Perera ",
  dateOfBirth: "2012-03-04",
  ...over,
})

describe("parseRegisterForm", () => {
  test("minimal form leaves optional fields out", () => {
    const r = parseRegisterForm(base(), TODAY)
    expect(r).toEqual({
      ok: true,
      input: {
        branchId: "b1",
        fullName: "Nimal Perera",
        dateOfBirth: "2012-03-04",
      },
    })
  })
  test("requires branch, name and a real past birth date", () => {
    const r = parseRegisterForm(
      base({ branchId: "", fullName: " ", dateOfBirth: "2027-01-01" }),
      TODAY
    )
    expect(r.ok).toBe(false)
    if (!r.ok)
      expect(Object.keys(r.errors).sort()).toEqual([
        "branchId",
        "dateOfBirth",
        "fullName",
      ])
    const bad = parseRegisterForm(base({ dateOfBirth: "2012-02-31" }), TODAY)
    expect(bad.ok).toBe(false)
  })
  test("login needs email or username and follows the username rules", () => {
    const none = parseRegisterForm(base({ giveLogin: true }), TODAY)
    expect(none.ok === false && none.errors.login).toBeTruthy()
    for (const u of ["ab", "a@b.lk", "Parent-77"]) {
      const r = parseRegisterForm(
        base({ giveLogin: true, loginUsername: u }),
        TODAY
      )
      expect(r.ok === false && r.errors.loginUsername).toBeTruthy()
    }
    const ok = parseRegisterForm(
      base({ giveLogin: true, loginUsername: "nimal.p", loginEmail: "n@x.lk" }),
      TODAY
    )
    expect(ok.ok && ok.input.login).toEqual({
      email: "n@x.lk",
      username: "nimal.p",
    })
    const off = parseRegisterForm(
      base({ giveLogin: false, loginUsername: "nimal.p" }),
      TODAY
    )
    expect(off.ok && off.input.login).toBeUndefined()
  })
  test("guardians need name and phone, no repeated number, one primary", () => {
    const g1 = { ...emptyGuardianRow(1), fullName: "A", phone: "0771234567" }
    const g2 = { ...emptyGuardianRow(2), fullName: "B", phone: "077 123 4567" }
    const dup = parseRegisterForm(base({ guardians: [g1, g2] }), TODAY)
    expect(dup.ok === false && dup.errors.guardians?.[2]?.phone).toBeTruthy()
    const missing = parseRegisterForm(
      base({ guardians: [emptyGuardianRow(3)] }),
      TODAY
    )
    expect(missing.ok === false && missing.errors.guardians?.[3]).toEqual({
      fullName: "Enter the name.",
      phone: "Enter the phone number.",
    })
    const g3 = { ...g2, phone: "0719876543" }
    const ok = parseRegisterForm(
      base({ guardians: [g1, g3], primaryKey: 2 }),
      TODAY
    )
    expect(ok.ok && ok.input.guardians?.map((g) => g.isPrimary)).toEqual([
      false,
      true,
    ])
    const first = parseRegisterForm(
      base({ guardians: [g1, g3], primaryKey: null }),
      TODAY
    )
    expect(first.ok && first.input.guardians?.map((g) => g.isPrimary)).toEqual([
      true,
      false,
    ])
  })
})

const student: StudentDetail["student"] = {
  id: "s",
  studentNo: "S1",
  fullName: "Nimal Perera",
  status: "active",
  dateOfBirth: "2012-03-04",
  userId: null,
  gender: "Male",
  schoolName: null,
  nic: null,
  contactEmail: null,
  contactPhone: null,
  createdAt: "2026-01-05T04:00:00.000Z",
}

describe("parseProfileEdit", () => {
  test("nothing changed is an empty edit", () => {
    expect(parseProfileEdit(profileFormFrom(student), student, TODAY)).toEqual({
      ok: true,
      input: {},
    })
  })
  test("sends only changed fields; cleared optional becomes null", () => {
    const f = {
      ...profileFormFrom(student),
      fullName: "Nimal P",
      gender: "",
      schoolName: "Royal",
      status: "alumni",
    }
    expect(parseProfileEdit(f, student, TODAY)).toEqual({
      ok: true,
      input: {
        fullName: "Nimal P",
        gender: null,
        schoolName: "Royal",
        status: "alumni",
      },
    })
  })
  test("rejects blank name, future birth date, bad email", () => {
    const f = {
      ...profileFormFrom(student),
      fullName: "",
      dateOfBirth: "2030-01-01",
      contactEmail: "x",
    }
    const r = parseProfileEdit(f, student, TODAY)
    expect(r.ok === false && Object.keys(r.errors).sort()).toEqual([
      "contactEmail",
      "dateOfBirth",
      "fullName",
    ])
  })
})

describe("guardian forms", () => {
  test("link", () => {
    expect(
      parseGuardianLink({
        fullName: " A  B ",
        phone: "0771234567",
        relationship: "",
        address: "",
        primary: true,
      })
    ).toEqual({
      ok: true,
      input: {
        fullName: "A B",
        phone: "0771234567",
        address: null,
        relationship: null,
        isPrimary: true,
      },
    })
    expect(
      parseGuardianLink({
        fullName: "",
        phone: "1",
        relationship: "",
        address: "",
        primary: false,
      }).ok
    ).toBe(false)
  })
  test("edit separates the parent's record from the link", () => {
    const g = {
      id: "g",
      fullName: "A",
      phone: "0771234567",
      address: "Kandy",
      relationship: "Mother",
      isPrimary: true,
      portalEnabled: false,
    }
    expect(
      parseGuardianEdit(
        { fullName: "A", address: "Kandy", relationship: "Mother" },
        g
      )
    ).toEqual({ ok: true, change: {} })
    expect(
      parseGuardianEdit(
        { fullName: "A2", address: "", relationship: "Aunt" },
        g
      )
    ).toEqual({
      ok: true,
      change: {
        guardian: { fullName: "A2", address: null },
        link: { relationship: "Aunt" },
      },
    })
  })
  test("phone", () => {
    expect(parsePhone(" 0771234567 ")).toEqual({
      ok: true,
      phone: "0771234567",
    })
    expect(parsePhone("12").ok).toBe(false)
  })
})

describe("phoneKey", () => {
  test("equivalent Sri Lankan formats are one number, different numbers stay different", () => {
    const k = phoneKey("0771234567")
    expect(phoneKey("+94 77 123 4567")).toBe(k)
    expect(phoneKey("771234567")).toBe(k)
    expect(phoneKey("0771234568")).not.toBe(k)
  })
})
