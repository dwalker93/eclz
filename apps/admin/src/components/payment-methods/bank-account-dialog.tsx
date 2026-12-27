"use client"

import { useState, type FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"

import { accountErrors, accountForm, createAccountBody, updateAccountBody, type AccountErrors, type AccountForm } from "@/hooks/payment-settings/account-form"
import type { BankAccountRow } from "@/hooks/payment-settings/types"
import { useSavePaymentSettings } from "@/hooks/payment-settings/use-payment-settings"

type Props = {
  /** Null adds an account. */
  account: BankAccountRow | null
  branches: { id: string; name: string }[]
  onClose: () => void
  onSaved: (message: string) => void
}

/** Mounted only while open, so every opening starts from the account as it is now. */
export function BankAccountDialog({ account, branches, onClose, onSaved }: Props) {
  const save = useSavePaymentSettings()
  const [form, setForm] = useState<AccountForm>(() => accountForm(account, branches))
  const [errors, setErrors] = useState<AccountErrors>({})
  const locked = account?.used === true

  function update(key: keyof AccountForm, value: string) {
    save.reset()
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (save.isPending) return
    const found = accountErrors(form, account)
    setErrors(found)
    if (Object.keys(found).length > 0) return
    const body = account ? updateAccountBody(form, account) : createAccountBody(form)
    if (Object.keys(body).length === 0) return onClose()
    try {
      await save.mutateAsync(account ? { path: `/admin/bank-accounts/${account.id}`, method: "PATCH", body } : { path: "/admin/bank-accounts", method: "POST", body })
    } catch {
      return
    }
    onSaved(account ? "Bank account saved." : "Bank account added.")
  }

  const field = (key: Exclude<keyof AccountForm, "branchId">, label: string, extra: { disabled?: boolean; placeholder?: string; hint?: string; inputMode?: "numeric" } = {}) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`account-${key}`}>{label}</Label>
      <Input
        id={`account-${key}`}
        value={form[key]}
        onChange={(event) => update(key, event.target.value)}
        disabled={extra.disabled}
        placeholder={extra.placeholder}
        inputMode={extra.inputMode}
        autoComplete="off"
        aria-invalid={errors[key] ? true : undefined}
        aria-describedby={errors[key] ? `account-${key}-error` : undefined}
      />
      {errors[key] ? (
        <p id={`account-${key}-error`} className="text-xs text-destructive">
          {errors[key]}
        </p>
      ) : extra.hint ? (
        <p className="text-xs text-muted-foreground">{extra.hint}</p>
      ) : null}
    </div>
  )

  return (
    <Dialog open onOpenChange={(next) => (next || save.isPending ? undefined : onClose())}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{account ? "Edit bank account" : "Add bank account"}</DialogTitle>
          <DialogDescription>
            {locked ? "Payments refer to this account, so its bank and number are locked. To change them, deactivate it and add a new one." : "An account belongs to one branch."}
          </DialogDescription>
        </DialogHeader>

        <form id="bank-account-form" className="flex flex-col gap-4" onSubmit={submit} noValidate>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="account-branch">Branch</Label>
            <Select items={branches.map((b) => ({ value: b.id, label: b.name }))} value={form.branchId || null} onValueChange={(value) => update("branchId", value ?? "")} disabled={account !== null}>
              <SelectTrigger id="account-branch" className="w-full" aria-invalid={errors.branchId ? true : undefined}>
                <SelectValue placeholder="Select a branch" />
              </SelectTrigger>
              <SelectContent>
                {branches.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {b.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {errors.branchId ? <p className="text-xs text-destructive">{errors.branchId}</p> : null}
          </div>
          {field("bankName", "Bank", { disabled: locked, placeholder: "e.g. Sampath Bank" })}
          {field("bankBranchName", "Bank branch (optional)")}
          {field("accountName", "Account name")}
          {field("accountNumber", account ? "New account number" : "Account number", {
            disabled: locked,
            inputMode: "numeric",
            hint: account ? `Leave empty to keep the number ending ${account.accountEnd}.` : undefined,
          })}
          {save.error ? (
            <p role="alert" className="text-sm text-destructive">
              {save.error.message}
            </p>
          ) : null}
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button type="submit" form="bank-account-form" disabled={save.isPending}>
            {save.isPending ? "Saving" : account ? "Save changes" : "Add account"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
