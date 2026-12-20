"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"
import { BanIcon, PlusIcon } from "lucide-react"

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import {
  DESCRIPTION_MAX,
  REASON_MAX,
  emptyAdjustDraft,
  isReduction,
  reducibleItems,
  validateAdjust,
  validateCancelReason,
} from "@/hooks/invoices/invoice-form"
import type { AdjustDraft, AdjustErrors } from "@/hooks/invoices/invoice-form"
import { itemText } from "@/hooks/invoices/invoice-view"
import type { AdjustmentKind, InvoiceItem, InvoiceRow } from "@/hooks/invoices/types"
import {
  useAdjustInvoice,
  useCancelInvoice,
} from "@/hooks/invoices/use-invoice-mutations"
import { formatMoney } from "@/hooks/payments/payment-view"
import { ApiError } from "@/lib/api-client"

type DoneHandler = (message: string) => void

const errorText = (e: unknown, fallback: string) =>
  e instanceof ApiError ? e.message : fallback

const kindOptions: { value: AdjustmentKind; label: string }[] = [
  { value: "adjustment", label: "Adjustment (add or reduce a charge)" },
  { value: "discount", label: "Discount (reduce a charge)" },
]

const heading = (invoice: InvoiceRow) =>
  `${invoice.studentName} · ${invoice.studentNo} · total ${formatMoney(invoice.total)}`

/** One adjustment or discount on an issued invoice. The server recomputes the total and refuses what would take it below what was paid. */
export function AdjustInvoiceDialog({
  invoice,
  items,
  open,
  onOpenChange,
  onDone,
}: {
  invoice: InvoiceRow | null
  items: InvoiceItem[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: DoneHandler
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open && invoice !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PlusIcon className="size-4" aria-hidden="true" />
            Adjust invoice
          </DialogTitle>
          <DialogDescription>
            {invoice ? heading(invoice) : ""}
          </DialogDescription>
        </DialogHeader>
        {open && invoice ? (
          <AdjustForm
            key={invoice.id}
            invoice={invoice}
            items={items}
            onSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onDone={(message) => {
              onOpenChange(false)
              onDone(message)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function AdjustForm({
  invoice,
  items,
  onSaving,
  onCancel,
  onDone,
}: {
  invoice: InvoiceRow
  items: InvoiceItem[]
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: DoneHandler
}) {
  const adjust = useAdjustInvoice()
  const [draft, setDraft] = useState<AdjustDraft>(emptyAdjustDraft)
  const [errors, setErrors] = useState<AdjustErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = adjust.isPending
  const targets = reducibleItems(items)
  const reduces = isReduction(draft) || (draft.kind === "discount" && draft.amount.trim() === "")
  const targetOptions = [
    { value: "", label: "Choose a charge" },
    ...targets.map((i) => ({
      value: i.id,
      label: `${itemText(i)} · ${formatMoney(i.amount)}`,
    })),
  ]

  function change(patch: Partial<AdjustDraft>, clear: (keyof AdjustErrors)[]) {
    setDraft((d) => ({ ...d, ...patch }))
    setErrors((e) => {
      const next = { ...e }
      for (const key of clear) delete next[key]
      return next
    })
    setServerError(null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const checked = validateAdjust(draft, items)
    if (checked.errors) {
      setErrors(checked.errors)
      return
    }
    setErrors({})
    setServerError(null)
    onSaving(true)
    adjust.mutate(
      { id: invoice.id, line: checked.body },
      {
        onSuccess: (result) =>
          onDone(
            `Line added. The invoice total is now ${formatMoney(result.invoice.total)}.`
          ),
        onError: (e) =>
          setServerError(errorText(e, "Could not add the line.")),
        onSettled: () => onSaving(false),
      }
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <Field id="adj-kind" label="Kind" required>
        <SelectField
          id="adj-kind"
          value={draft.kind}
          options={kindOptions}
          disabled={saving}
          onChange={(kind) => change({ kind: kind || "adjustment" }, ["amount", "appliesToItemId"])}
        />
      </Field>

      <Field
        id="adj-amount"
        label={draft.kind === "discount" ? "Amount to take off" : "Amount"}
        required
        error={errors.amount}
        hint={
          draft.kind === "discount"
            ? "Type it as a positive amount; it is taken off the charge."
            : "250 adds a charge; -250 reduces one."
        }
      >
        <Input
          id="adj-amount"
          inputMode="decimal"
          value={draft.amount}
          onChange={(e) => change({ amount: e.target.value }, ["amount", "appliesToItemId"])}
          disabled={saving}
          maxLength={14}
          aria-invalid={errors.amount ? true : undefined}
          aria-describedby={errors.amount ? "adj-amount-error" : undefined}
          placeholder="0.00"
        />
      </Field>

      {reduces ? (
        <Field
          id="adj-target"
          label="Charge it reduces"
          required
          error={errors.appliesToItemId}
        >
          <SelectField
            id="adj-target"
            value={draft.appliesToItemId}
            options={targetOptions}
            disabled={saving || targets.length === 0}
            invalid={Boolean(errors.appliesToItemId)}
            onChange={(id) => change({ appliesToItemId: id }, ["appliesToItemId", "amount"])}
          />
          {targets.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              This invoice has no charge left to reduce.
            </p>
          ) : null}
        </Field>
      ) : null}

      <Field
        id="adj-description"
        label="Description"
        required
        error={errors.description}
        hint="Shown on the invoice."
      >
        <Input
          id="adj-description"
          value={draft.description}
          onChange={(e) => change({ description: e.target.value }, ["description"])}
          disabled={saving}
          maxLength={DESCRIPTION_MAX + 50}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={errors.description ? "adj-description-error" : undefined}
          placeholder={draft.kind === "discount" ? "Sibling discount" : "Late fee"}
        />
      </Field>

      <Field
        id="adj-reason"
        label="Reason"
        required
        error={errors.reason}
        hint={`${draft.reason.trim().length}/${REASON_MAX}. Kept in the audit log.`}
      >
        <Textarea
          id="adj-reason"
          value={draft.reason}
          onChange={(e) => change({ reason: e.target.value }, ["reason"])}
          disabled={saving}
          maxLength={REASON_MAX + 100}
          rows={3}
          aria-invalid={errors.reason ? true : undefined}
          aria-describedby={errors.reason ? "adj-reason-error" : undefined}
          placeholder="Why is the invoice being corrected?"
        />
      </Field>

      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Adding…" : "Add line"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/** Cancels an issued invoice. Its items are cancelled with it, and the billing job may bill the period again. */
export function CancelInvoiceDialog({
  invoice,
  open,
  onOpenChange,
  onDone,
}: {
  invoice: InvoiceRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: DoneHandler
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open && invoice !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BanIcon className="size-4" aria-hidden="true" />
            Cancel invoice
          </DialogTitle>
          <DialogDescription>
            {invoice ? heading(invoice) : ""}
          </DialogDescription>
        </DialogHeader>
        {open && invoice ? (
          <CancelForm
            key={invoice.id}
            invoice={invoice}
            onSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onDone={(message) => {
              onOpenChange(false)
              onDone(message)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CancelForm({
  invoice,
  onSaving,
  onCancel,
  onDone,
}: {
  invoice: InvoiceRow
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: DoneHandler
}) {
  const cancel = useCancelInvoice()
  const [reason, setReason] = useState("")
  const [reasonError, setReasonError] = useState<string | undefined>()
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = cancel.isPending

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const checked = validateCancelReason(reason)
    if (checked.error !== null) {
      setReasonError(checked.error)
      return
    }
    setReasonError(undefined)
    setServerError(null)
    onSaving(true)
    cancel.mutate(
      { id: invoice.id, reason: checked.value },
      {
        onSuccess: () =>
          onDone("Invoice cancelled. The billing job may bill the period again."),
        onError: (e) =>
          setServerError(errorText(e, "Could not cancel the invoice.")),
        onSettled: () => onSaving(false),
      }
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
        <span className="font-medium">Cancelling this invoice</span>
        <span className="text-muted-foreground">
          The invoice and its items stay on record as cancelled; nothing is
          deleted. It no longer counts as owed, and the billing job is free to
          bill the same period again. An invoice that has payments on it cannot
          be cancelled.
        </span>
      </div>
      <Field
        id="cancel-reason"
        label="Reason"
        required
        error={reasonError}
        hint={`${reason.trim().length}/${REASON_MAX}. Kept in the audit log.`}
      >
        <Textarea
          id="cancel-reason"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value)
            setReasonError(undefined)
            setServerError(null)
          }}
          disabled={saving}
          maxLength={REASON_MAX + 100}
          rows={3}
          aria-invalid={reasonError ? true : undefined}
          aria-describedby={reasonError ? "cancel-reason-error" : undefined}
          placeholder="Why is this invoice being cancelled?"
        />
      </Field>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Keep invoice
        </Button>
        <Button type="submit" variant="destructive" disabled={saving}>
          {saving ? "Cancelling…" : "Cancel invoice"}
        </Button>
      </DialogFooter>
    </form>
  )
}
