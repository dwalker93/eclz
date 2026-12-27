"use client"

import { useState } from "react"
import type { FormEvent, ReactNode } from "react"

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
import { Label } from "@workspace/ui/components/label"
import { Textarea } from "@workspace/ui/components/textarea"

import { FileField } from "@/components/files/file-field"
import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"
import {
  discardBody,
  paidBody,
  REASON_MAX,
  REFERENCE_MAX,
  validatePaid,
  type PaidErrors,
  type PaidForm,
} from "@/hooks/payouts/payout-form"
import { money } from "@/hooks/payouts/payout-view"
import { rememberingUploader } from "@/lib/upload"
import type { PayoutRow } from "@/hooks/payouts/types"
import {
  useApprovePayout,
  useDiscardPayout,
  useMarkPayoutPaid,
} from "@/hooks/payouts/use-payouts"

export type PayoutAction = "approve" | "paid" | "discard"

type Props = {
  action: PayoutAction | null
  payout: PayoutRow
  /** True while the payout is being read again: what is shown may be about to change. */
  reading: boolean
  onClose: () => void
  onDone: (message: string, action: PayoutAction) => void
}

const titles: Record<PayoutAction, string> = {
  approve: "Approve payout",
  paid: "Mark as paid",
  discard: "Discard draft",
}

/** A save in flight cannot be dismissed, and the body is mounted only while open so every opening starts fresh. */
export function PayoutActionDialog({ action, ...rest }: Props) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={action !== null}
      onOpenChange={(next) => {
        if (!next && !saving) rest.onClose()
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-md">
        {action ? (
          <>
            <DialogHeader>
              <DialogTitle>{titles[action]}</DialogTitle>
              <DialogDescription>
                {rest.payout.lecturerName} · {money(rest.payout.netPayable)}
              </DialogDescription>
            </DialogHeader>
            {action === "approve" ? (
              <ApproveBody {...rest} saving={saving} onSaving={setSaving} />
            ) : action === "discard" ? (
              <DiscardBody {...rest} saving={saving} onSaving={setSaving} />
            ) : (
              <OrganizationDayGate>
                {(today) => (
                  <PaidBody
                    {...rest}
                    today={today}
                    saving={saving}
                    onSaving={setSaving}
                  />
                )}
              </OrganizationDayGate>
            )}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

type BodyProps = Omit<Props, "action"> & {
  saving: boolean
  onSaving: (saving: boolean) => void
}

/** Runs a save, keeping the dialog open with the server's words when it is refused. */
function useSave(onSaving: (saving: boolean) => void) {
  const [error, setError] = useState<string | null>(null)
  async function save<T>(run: () => Promise<T>, done: (result: T) => void) {
    setError(null)
    onSaving(true)
    try {
      const result = await run()
      onSaving(false)
      done(result)
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work. Try again.")
      onSaving(false)
    }
  }
  return { error, save }
}

function Actions({
  error,
  saving,
  disabled,
  label,
  onClose,
  destructive,
  children,
  onSubmit,
}: {
  error: string | null
  saving: boolean
  disabled?: boolean
  label: string
  onClose: () => void
  destructive?: boolean
  children: ReactNode
  onSubmit: () => void
}) {
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        if (!saving && !disabled) onSubmit()
      }}
    >
      <fieldset disabled={saving} className="contents">
        {children}
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <DialogFooter className="gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onClose}
          disabled={saving}
        >
          Cancel
        </Button>
        <Button
          type="submit"
          variant={destructive ? "destructive" : "default"}
          disabled={saving || disabled}
        >
          {saving ? "Saving…" : label}
        </Button>
      </DialogFooter>
    </form>
  )
}

function ApproveBody({
  payout,
  reading,
  saving,
  onSaving,
  onClose,
  onDone,
}: BodyProps) {
  const approve = useApprovePayout()
  const { error, save } = useSave(onSaving)
  return (
    <Actions
      error={error}
      saving={saving}
      disabled={reading}
      label="Approve"
      onClose={onClose}
      onSubmit={() =>
        void save(
          () =>
            approve.mutateAsync({
              id: payout.id,
              expectedNet: payout.netPayable,
            }),
          (r) =>
            onDone(
              `Payout approved: ${money(r.payout.netPayable)} to ${payout.lecturerName}.`,
              "approve"
            )
        )
      }
    >
      <p className="text-sm">
        You are approving <strong>{money(payout.netPayable)}</strong>. After
        approval the amount is fixed: a payment voided later is taken from the
        next payout.
      </p>
    </Actions>
  )
}

function PaidBody({
  payout,
  reading,
  saving,
  onSaving,
  onClose,
  onDone,
  today,
}: BodyProps & { today: string }) {
  const [form, setForm] = useState<PaidForm>({ reference: "", paidOn: today })
  const [errors, setErrors] = useState<PaidErrors>({})
  const paid = useMarkPayoutPaid()
  const [upload] = useState(() => rememberingUploader("payout_proof"))
  const dayBlocked = useDaySubmitBlocked()
  const { error, save } = useSave(onSaving)

  return (
    <Actions
      error={error}
      saving={saving}
      disabled={reading || dayBlocked}
      label="Mark as paid"
      onClose={onClose}
      onSubmit={() => {
        const found = validatePaid(form, today)
        setErrors(found)
        if (Object.keys(found).length > 0) return
        void save(
          async () => {
            const proofFileId = form.proof ? await upload(form.proof) : undefined
            return paid.mutateAsync({ id: payout.id, ...paidBody(form, proofFileId) })
          },
          () => onDone(`Payout to ${payout.lecturerName} marked as paid.`, "paid")
        )
      }}
    >
      <p className="text-sm text-muted-foreground">
        This records a payment you have already made. It cannot be undone.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="payout-reference">Payment reference</Label>
        <Input
          id="payout-reference"
          value={form.reference}
          maxLength={REFERENCE_MAX}
          onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
          aria-invalid={errors.reference !== undefined}
        />
        {errors.reference ? (
          <p className="text-xs text-destructive">{errors.reference}</p>
        ) : null}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="payout-paid-on">Paid on</Label>
        <Input
          id="payout-paid-on"
          type="date"
          max={today}
          value={form.paidOn}
          onChange={(e) => setForm((p) => ({ ...p, paidOn: e.target.value }))}
          aria-invalid={errors.paidOn !== undefined}
        />
        {errors.paidOn ? (
          <p className="text-xs text-destructive">{errors.paidOn}</p>
        ) : null}
      </div>
      <FileField
        id="payout-proof"
        label="Proof of payment (optional)"
        purpose="payout_proof"
        disabled={saving}
        error={errors.proof}
        onChange={(proof) => setForm((p) => ({ ...p, proof }))}
      />
    </Actions>
  )
}

function DiscardBody({
  payout,
  reading,
  saving,
  onSaving,
  onClose,
  onDone,
}: BodyProps) {
  const [reason, setReason] = useState("")
  const discard = useDiscardPayout()
  const { error, save } = useSave(onSaving)
  return (
    <Actions
      error={error}
      saving={saving}
      disabled={reading}
      destructive
      label="Discard draft"
      onClose={onClose}
      onSubmit={() =>
        void save(
          () => discard.mutateAsync({ id: payout.id, ...discardBody(reason) }),
          () =>
            onDone(
              `Draft discarded. Its entries are back on ${payout.lecturerName}'s balance.`,
              "discard"
            )
        )
      }
    >
      <p className="text-sm">
        The draft is removed and its entries go back to the lecturer&apos;s
        balance.
      </p>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="payout-reason">Reason (optional)</Label>
        <Textarea
          id="payout-reason"
          value={reason}
          maxLength={REASON_MAX}
          onChange={(e) => setReason(e.target.value)}
        />
      </div>
    </Actions>
  )
}
