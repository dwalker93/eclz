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
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"

import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"
import {
  createBody,
  validateCreate,
  type CreateErrors,
  type CreateForm,
} from "@/hooks/payouts/payout-form"
import { blockerText, money } from "@/hooks/payouts/payout-view"
import type { PayoutBalance } from "@/hooks/payouts/types"
import { useCreatePayout, usePayoutPreview } from "@/hooks/payouts/use-payouts"

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Lecturers with unpaid earnings. */
  balances: PayoutBalance[]
  /** The lecturer whose "Create payout" was pressed; empty to choose. */
  lecturerId: string
  onCreated: (payoutId: string, lecturerName: string) => void
}

export function PayoutCreateDialog({ open, onOpenChange, ...rest }: Props) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open}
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
          <DialogTitle>Create payout</DialogTitle>
          <DialogDescription>
            Makes a draft from the lecturer&apos;s unpaid earnings. Nothing is paid
            until it is approved and marked as paid.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <OrganizationDayGate>
            {(today) => (
              <CreateFields
                {...rest}
                today={today}
                saving={saving}
                onSaving={setSaving}
                onCancel={() => onOpenChange(false)}
              />
            )}
          </OrganizationDayGate>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CreateFields({
  today,
  balances,
  lecturerId,
  saving,
  onSaving,
  onCancel,
  onCreated,
}: Omit<Props, "open" | "onOpenChange"> & {
  today: string
  saving: boolean
  onSaving: (saving: boolean) => void
  onCancel: () => void
}) {
  const [form, setForm] = useState<CreateForm>({
    lecturerId,
    lastDay: today,
    firstDay: "",
  })
  const [serverError, setServerError] = useState<string | null>(null)
  const dayBlocked = useDaySubmitBlocked()
  const create = useCreatePayout()
  const errors: CreateErrors = validateCreate(form, today)
  const previewable = !errors.lecturerId && !errors.lastDay
  const preview = usePayoutPreview(
    form.lecturerId,
    previewable ? createBody(form).periodEnd : "",
    previewable && !saving
  )
  const options = balances.map((b) => ({
    value: b.lecturerId,
    label: b.lecturerName,
  }))
  const name =
    options.find((o) => o.value === form.lecturerId)?.label ?? "the lecturer"
  const ready =
    Object.keys(errors).length === 0 &&
    preview.data !== undefined &&
    !preview.isFetching &&
    !preview.isError &&
    preview.data.blocker === null

  function set<K extends keyof CreateForm>(key: K, value: CreateForm[K]) {
    setForm((p) => ({ ...p, [key]: value }))
    setServerError(null)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || !ready) return
    setServerError(null)
    onSaving(true)
    try {
      const result = await create.mutateAsync(createBody(form))
      if (result.status === "created") {
        onSaving(false)
        onCancel()
        onCreated(result.payout.id, name)
        return
      }
      setServerError(
        `No payout was created. ${blockerText(result.reason)}`
      )
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not create the payout."
      )
    }
    onSaving(false)
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={submit} noValidate>
      <fieldset disabled={saving} className="contents">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="payout-lecturer">Lecturer</Label>
          <Select
            items={options}
            value={form.lecturerId}
            onValueChange={(v) => set("lecturerId", v ?? "")}
            disabled={saving}
          >
            <SelectTrigger id="payout-lecturer" className="w-full">
              <SelectValue placeholder="Choose a lecturer" />
            </SelectTrigger>
            <SelectContent>
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payout-last-day">Include earnings up to</Label>
            <Input
              id="payout-last-day"
              type="date"
              max={today}
              value={form.lastDay}
              onChange={(e) => set("lastDay", e.target.value)}
              aria-invalid={errors.lastDay !== undefined}
            />
            {errors.lastDay ? (
              <p className="text-xs text-destructive">{errors.lastDay}</p>
            ) : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="payout-first-day">Period starts (optional)</Label>
            <Input
              id="payout-first-day"
              type="date"
              max={form.lastDay || today}
              value={form.firstDay}
              onChange={(e) => set("firstDay", e.target.value)}
              aria-invalid={errors.firstDay !== undefined}
            />
            {errors.firstDay ? (
              <p className="text-xs text-destructive">{errors.firstDay}</p>
            ) : null}
          </div>
        </div>

        <div className="rounded-lg border p-4 text-sm" aria-live="polite">
          {!previewable ? (
            <p className="text-muted-foreground">
              Choose a lecturer and a day to see what the payout would hold.
            </p>
          ) : preview.isError ? (
            <div className="flex items-center gap-3 text-destructive">
              <p>{preview.error.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void preview.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : !preview.data ? (
            <p className="text-muted-foreground">Working out the amounts…</p>
          ) : (
            <div className="flex flex-col gap-2">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
                <dt className="text-muted-foreground">Entries</dt>
                <dd className="text-right tabular-nums">
                  {preview.data.entryCount}
                </dd>
                <dt className="text-muted-foreground">Collected</dt>
                <dd className="text-right tabular-nums">
                  {money(preview.data.gross)}
                </dd>
                <dt className="text-muted-foreground">Commission</dt>
                <dd className="text-right tabular-nums">
                  {money(preview.data.commission)}
                </dd>
                <dt className="font-medium">To pay</dt>
                <dd className="text-right font-medium tabular-nums">
                  {money(preview.data.net)}
                </dd>
              </dl>
              {preview.data.blocker ? (
                <p className="text-amber-700 dark:text-amber-400">
                  {blockerText(preview.data.blocker)}
                </p>
              ) : null}
            </div>
          )}
        </div>
      </fieldset>

      {serverError ? (
        <p role="alert" className="text-sm text-destructive">
          {serverError}
        </p>
      ) : null}

      <DialogFooter className="gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </Button>
        <Button type="submit" disabled={!ready || saving || dayBlocked}>
          {saving ? "Creating…" : "Create draft"}
        </Button>
      </DialogFooter>
    </form>
  )
}
