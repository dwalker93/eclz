import { describe, expect, test } from "bun:test"
import { accountErrors, accountForm, createAccountBody, updateAccountBody } from "./account-form"
import type { BankAccountRow } from "./types"

const account: BankAccountRow = { id: "a", branchId: "b1", branchName: "Colombo", bankName: "BOC", bankBranchName: null, accountName: "Institute", accountEnd: "4321", isActive: true, used: false }

describe("bank account form", () => {
  test("a new account takes the only branch, and needs one when there are several", () => {
    expect(accountForm(null, [{ id: "b1" }]).branchId).toBe("b1")
    expect(accountForm(null, [{ id: "b1" }, { id: "b2" }]).branchId).toBe("")
  })

  test("a new account needs every field and a number of digits", () => {
    expect(Object.keys(accountErrors(accountForm(null, []), null)).sort()).toEqual(["accountName", "accountNumber", "bankName", "branchId"])
    const form = { branchId: "b1", bankName: " BOC ", bankBranchName: " ", accountName: " Institute ", accountNumber: "1234-5678 90" }
    expect(accountErrors(form, null)).toEqual({})
    expect(accountErrors({ ...form, accountNumber: "1234" }, null).accountNumber).toBeDefined()
    expect(accountErrors({ ...form, accountNumber: "12345A" }, null).accountNumber).toBeDefined()
    expect(createAccountBody(form)).toEqual({ branchId: "b1", bankName: "BOC", bankBranchName: null, accountName: "Institute", accountNumber: "1234-5678 90" })
  })

  test("editing keeps the number unless a new one is typed, and sends only changes", () => {
    const form = accountForm(account, [])
    expect(accountErrors(form, account)).toEqual({})
    expect(updateAccountBody(form, account)).toEqual({})
    expect(accountErrors({ ...form, accountNumber: "12" }, account).accountNumber).toBeDefined()
    expect(updateAccountBody({ ...form, bankBranchName: " Fort ", accountNumber: "99999" }, account)).toEqual({ bankBranchName: "Fort", accountNumber: "99999" })
    expect(updateAccountBody({ ...form, bankName: "HNB ", accountName: "Fees" }, account)).toEqual({ bankName: "HNB", accountName: "Fees" })
  })
})
