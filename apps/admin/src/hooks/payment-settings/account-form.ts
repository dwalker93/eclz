import type { BankAccountRow } from "./types"

export type AccountForm = { branchId: string; bankName: string; bankBranchName: string; accountName: string; accountNumber: string }
export type AccountErrors = Partial<Record<keyof AccountForm, string>>

/** The number starts empty on an edit: the screen only holds its last four digits, and leaving it empty keeps it. */
export function accountForm(account: BankAccountRow | null, branches: { id: string }[]): AccountForm {
  return {
    branchId: account?.branchId ?? (branches.length === 1 ? branches[0]!.id : ""),
    bankName: account?.bankName ?? "",
    bankBranchName: account?.bankBranchName ?? "",
    accountName: account?.accountName ?? "",
    accountNumber: "",
  }
}

export function accountErrors(form: AccountForm, account: BankAccountRow | null): AccountErrors {
  const errors: AccountErrors = {}
  if (!form.branchId) errors.branchId = "Choose a branch."
  if (!form.bankName.trim()) errors.bankName = "A bank name is needed."
  if (!form.accountName.trim()) errors.accountName = "An account name is needed."
  const number = form.accountNumber.replace(/[\s-]/g, "")
  if ((!account || number) && !/^\d{5,30}$/.test(number)) errors.accountNumber = "An account number has 5 to 30 digits."
  return errors
}

export function createAccountBody(form: AccountForm) {
  return {
    branchId: form.branchId,
    bankName: form.bankName.trim(),
    bankBranchName: form.bankBranchName.trim() || null,
    accountName: form.accountName.trim(),
    accountNumber: form.accountNumber,
  }
}

/** Only what was changed, so a locked bank or number is never sent back. */
export function updateAccountBody(form: AccountForm, was: BankAccountRow) {
  const body: { bankName?: string; bankBranchName?: string | null; accountName?: string; accountNumber?: string } = {}
  if (form.bankName !== was.bankName) body.bankName = form.bankName.trim()
  if (form.bankBranchName !== (was.bankBranchName ?? "")) body.bankBranchName = form.bankBranchName.trim() || null
  if (form.accountName !== was.accountName) body.accountName = form.accountName.trim()
  if (form.accountNumber.trim()) body.accountNumber = form.accountNumber
  return body
}
