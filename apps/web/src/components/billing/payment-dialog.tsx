"use client"

import { useState } from "react"
import type { FormEvent, ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { api } from "@/lib/api-client"
import { money, SLIP_ACCEPT, SLIP_HINT, staleDraft, todayIn, uploadSlip, validatePayment, type Account, type Billing, type PaymentErrors, type PaymentForm } from "@/lib/billing"

export function PaymentDialog({
  billing,
  base,
  uploadBase,
  open,
  onOpenChange,
  onSent,
}: {
  billing: Billing
  base: string
  uploadBase: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Called after every attempt that reached the server, so the page shows what is there now. */
  onSent: (message: string | null) => void
}) {
  const [sending, setSending] = useState(false)
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && sending) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!sending} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Send a bank transfer</DialogTitle>
          <DialogDescription>
            Pay into one of these accounts first, then send the slip. The office checks it before your balance changes.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <Fields
            billing={billing}
            base={base}
            uploadBase={uploadBase}
            sending={sending}
            onSending={setSending}
            onCancel={() => onOpenChange(false)}
            onSent={onSent}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}

function Fields({
  billing,
  base,
  uploadBase,
  sending,
  onSending,
  onCancel,
  onSent,
  onDone,
}: {
  billing: Billing
  base: string
  uploadBase: string
  sending: boolean
  onSending: (sending: boolean) => void
  onCancel: () => void
  onSent: (message: string | null) => void
  onDone: () => void
}) {
  const today = todayIn(billing.timeZone)
  const [form, setForm] = useState<PaymentForm>(() => ({
    bankAccountId: billing.accounts.length === 1 ? billing.accounts[0]!.id : "",
    amount: "",
    paidOn: today,
    referenceNo: "",
    slip: null,
  }))
  const [errors, setErrors] = useState<PaymentErrors>({})
  const [failure, setFailure] = useState<string | null>(null)
  // The last slip uploaded, so sending again after a refused payment does not upload it twice.
  const [uploaded, setUploaded] = useState<{ file: File; id: string } | null>(null)
  // Who and where the money is for, as shown when it was chosen. What is sent is this, not what a later reload says.
  const [studentId] = useState(billing.student.id)
  const [chosen, setChosen] = useState<Account | undefined>(() => billing.accounts.find((a) => a.id === form.bankAccountId))
  const account = billing.accounts.find((a) => a.id === form.bankAccountId)
  const stale = staleDraft(billing, studentId, chosen)

  function set<K extends keyof PaymentForm>(key: K, value: PaymentForm[K]) {
    setForm((p) => ({ ...p, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
    setFailure(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (sending || stale) return
    const found = validatePayment(form, billing, today)
    setErrors(found)
    if (Object.keys(found).length > 0 || !form.slip) return
    onSending(true)
    setFailure(null)
    try {
      let slipFileId = uploaded?.file === form.slip ? uploaded.id : null
      if (!slipFileId) {
        slipFileId = await uploadSlip(uploadBase, form.slip)
        setUploaded({ file: form.slip, id: slipFileId })
      }
      await api(`${base}/payments`, {
        method: "POST",
        // The student, bank and number as shown, so that a change made meanwhile is noticed.
        body: { studentId, bankAccountId: chosen!.id, bankName: chosen!.bankName, accountNumber: chosen!.accountNumber, amount: form.amount.trim(), paidOn: form.paidOn, referenceNo: form.referenceNo.trim(), slipFileId },
      })
      onSending(false)
      onDone()
      onSent("Payment sent. It will show as verified once the office has checked it.")
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "Could not send the payment.")
      onSending(false)
      onSent(null)
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <fieldset disabled={sending || !!stale} className="contents">
        <Field id="payment-account" label="Paid into" error={errors.bankAccountId}>
          <select
            id="payment-account"
            value={form.bankAccountId}
            onChange={(e) => {
              set("bankAccountId", e.target.value)
              setChosen(billing.accounts.find((a) => a.id === e.target.value))
            }}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">Choose an account</option>
            {billing.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.bankName} · {a.accountNumber} ({a.branchName})
              </option>
            ))}
          </select>
        </Field>
        {account ? (
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
            <dt className="text-muted-foreground">Account name</dt>
            <dd className="break-words">{account.accountName}</dd>
            <dt className="text-muted-foreground">Account number</dt>
            <dd className="font-mono break-all">{account.accountNumber}</dd>
            <dt className="text-muted-foreground">Bank</dt>
            <dd>{[account.bankName, account.bankBranch].filter(Boolean).join(" · ")}</dd>
            <dt className="text-muted-foreground">Due in branch</dt>
            <dd>{money(billing.owedByBranch.find((o) => o.branchId === account.branchId)?.amount ?? "0")}</dd>
          </dl>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="payment-amount" label="Amount (LKR)" error={errors.amount}>
            <Input id="payment-amount" inputMode="decimal" value={form.amount} onChange={(e) => set("amount", e.target.value)} aria-invalid={!!errors.amount} />
          </Field>
          <Field id="payment-date" label="Date paid" error={errors.paidOn}>
            <Input id="payment-date" type="date" max={today} value={form.paidOn} onChange={(e) => set("paidOn", e.target.value)} aria-invalid={!!errors.paidOn} />
          </Field>
        </div>
        <Field id="payment-reference" label="Bank reference" error={errors.referenceNo}>
          <Input id="payment-reference" value={form.referenceNo} maxLength={100} onChange={(e) => set("referenceNo", e.target.value)} aria-invalid={!!errors.referenceNo} />
        </Field>
        <Field id="payment-slip" label="Payment slip" error={errors.slip} hint={SLIP_HINT}>
          <Input id="payment-slip" type="file" accept={SLIP_ACCEPT} onChange={(e) => set("slip", e.target.files?.[0] ?? null)} aria-invalid={!!errors.slip} />
        </Field>
      </fieldset>

      {stale || failure ? (
        <p role="alert" className="text-sm text-destructive">
          {stale ?? failure}
        </p>
      ) : null}
      <DialogFooter className="gap-2">
        <Button type="button" variant="outline" onClick={onCancel} disabled={sending}>
          Cancel
        </Button>
        <Button type="submit" disabled={sending || !!stale}>
          {sending ? "Sending…" : "Send payment"}
        </Button>
      </DialogFooter>
    </form>
  )
}
