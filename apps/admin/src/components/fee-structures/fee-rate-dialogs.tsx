"use client"

import { useRef, useState } from "react"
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

import {
  parsePlanEdit,
  parsePlanForm,
  parseRateForm,
  planFormFrom,
  rateFormFrom,
  suggestedRateStart,
  type PlanFormErrors,
  type PlanFormState,
  type RateFormErrors,
  type RateFormState,
} from "@/hooks/fee-structures/fee-form"
import { formatAmount } from "@/hooks/fee-structures/fee-view"
import {
  useDaySubmitBlocked,
  useOrganizationDay,
} from "@/hooks/organization/use-organization-day"
import {
  OrganizationDayGate,
  OrganizationDayStatus,
} from "@/components/organization/organization-day-gate"
import type {
  FeeRateRow,
  FeeStructureRow,
  InstallmentEdit,
  InstallmentInput,
  InstallmentOptionRow,
  RateInput,
} from "@/hooks/fee-structures/types"
import { formatDisplayDate } from "@/lib/students-data"
import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"

/** The shared frame: a save in flight cannot be dismissed, and the body is mounted only while open so every opening starts fresh. */
function Frame({
  open,
  onOpenChange,
  saving,
  title,
  description,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  saving: boolean
  title: string
  description: string
  children: ReactNode
}) {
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
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {open ? children : null}
      </DialogContent>
    </Dialog>
  )
}

/** Runs a save once at a time and keeps the error for the dialog. */
function useSaver() {
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)
  const inFlight = useRef(false)
  async function run(save: () => Promise<void>, fallback: string) {
    if (inFlight.current) return
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    try {
      await save()
    } catch (error) {
      setServerError(error instanceof Error ? error.message : fallback)
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }
  return { saving, serverError, run }
}

/* ---------- add a rate ---------- */

export function AddRateDialog({
  open,
  onOpenChange,
  structure,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  structure: FeeStructureRow | null
  onSave: (input: RateInput) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Frame
      open={open}
      onOpenChange={onOpenChange}
      saving={saving}
      title="Add a new rate"
      description="The rate for that grade that applies on the start date ends there. Invoices already issued never change."
    >
      {structure ? (
        <OrganizationDayGate>
          {(today) => (
            <AddRateForm
              structure={structure}
              today={today}
              onSaving={setSaving}
              onCancel={() => onOpenChange(false)}
              onSave={onSave}
            />
          )}
        </OrganizationDayGate>
      ) : null}
    </Frame>
  )
}

function AddRateForm({
  structure,
  today,
  onSaving,
  onCancel,
  onSave,
}: {
  structure: FeeStructureRow
  /** The organization's day, from the settings (the form never starts without it). */
  today: string
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onSave: (input: RateInput) => Promise<void>
}) {
  const [form, setForm] = useState<RateFormState>(() =>
    rateFormFrom(today, structure.rates)
  )
  const [errors, setErrors] = useState<RateFormErrors>({})
  const { saving, serverError, run } = useSaver()
  const dayBlocked = useDaySubmitBlocked()
  const suggested = suggestedRateStart(
    structure.rates,
    form.gradeLevelId,
    today
  )
  const grades = [
    { value: "", label: "All grades" },
    ...structure.course.grades.map((g) => ({ value: g.id, label: g.name })),
  ]

  function set<K extends keyof RateFormState>(key: K, value: RateFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) =>
      previous[key] ? { ...previous, [key]: undefined } : previous
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = parseRateForm(form, today)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    setErrors({})
    onSaving(true)
    await run(() => onSave(parsed.input), "Could not add the rate.")
    onSaving(false)
  }

  return (
    <>
      <form
        id="fee-rate-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <p className="text-sm text-muted-foreground">
          {structure.name} · {structure.course.name}
        </p>
        <Field
          id="rate-grade"
          label="Grade"
          hint="A grade rate wins over the all-grades rate for students billed at that grade."
        >
          <SelectField
            id="rate-grade"
            value={form.gradeLevelId}
            options={grades}
            disabled={saving}
            onChange={(value) => {
              // The suggested start follows the grade, but a date the person chose is kept.
              const was = suggestedRateStart(
                structure.rates,
                form.gradeLevelId,
                today
              )
              setForm((previous) => ({
                ...previous,
                gradeLevelId: value,
                effectiveFrom:
                  previous.effectiveFrom === was
                    ? suggestedRateStart(structure.rates, value, today)
                    : previous.effectiveFrom,
              }))
            }}
          />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="rate-amount"
            label="New amount (LKR)"
            required
            error={errors.amount}
          >
            <Input
              id="rate-amount"
              inputMode="decimal"
              value={form.amount}
              onChange={(event) => set("amount", event.target.value)}
              disabled={saving}
              aria-invalid={errors.amount ? true : undefined}
              aria-describedby={errors.amount ? "rate-amount-error" : undefined}
            />
          </Field>
          <Field
            id="rate-from"
            label="Effective from"
            required
            error={errors.effectiveFrom}
            hint={
              suggested > today
                ? "A rate for this grade already starts before this day, so the first free day is suggested."
                : "Today or later."
            }
          >
            <Input
              id="rate-from"
              type="date"
              min={today}
              value={form.effectiveFrom}
              onChange={(event) => set("effectiveFrom", event.target.value)}
              disabled={saving}
              aria-invalid={errors.effectiveFrom ? true : undefined}
            />
          </Field>
        </div>
        <ServerError message={serverError} />
      </form>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="fee-rate-form"
          disabled={saving || dayBlocked}
        >
          {saving ? "Saving…" : "Add rate"}
        </Button>
      </DialogFooter>
    </>
  )
}

/* ---------- end or remove a rate ---------- */

export function EndRateDialog({
  open,
  onOpenChange,
  structure,
  rate,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  structure: FeeStructureRow | null
  rate: FeeRateRow | null
  /** `effectiveTo` is given for a rate that applies, and left out when a rate that has not started is removed. */
  onSave: (rateId: string, effectiveTo?: string) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const day = useOrganizationDay()
  const today = day.today
  const scheduled = rate && today !== null ? rate.effectiveFrom > today : false
  return (
    <Frame
      open={open}
      onOpenChange={onOpenChange}
      saving={saving}
      title={scheduled ? "Remove scheduled rate" : "End rate"}
      description={
        scheduled
          ? "This rate has not started, so nothing was billed with it. It is removed. If it was added over an earlier rate, that rate's end date is restored."
          : "Choose the first day the rate no longer applies. Students with no other rate for their grade will fail to bill from then, so add the next rate first."
      }
    >
      {structure && rate ? (
        today !== null ? (
          <>
            <OrganizationDayStatus day={day} />
            <EndRateForm
              rate={rate}
              scheduled={scheduled}
              today={today}
              onSaving={setSaving}
              onCancel={() => onOpenChange(false)}
              onSave={onSave}
            />
          </>
        ) : (
          <OrganizationDayStatus day={day} />
        )
      ) : null}
    </Frame>
  )
}

function EndRateForm({
  rate,
  scheduled,
  today,
  onSaving,
  onCancel,
  onSave,
}: {
  rate: FeeRateRow
  scheduled: boolean
  today: string
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onSave: (rateId: string, effectiveTo?: string) => Promise<void>
}) {
  const [to, setTo] = useState("")
  const [error, setError] = useState<string | undefined>()
  const { saving, serverError, run } = useSaver()
  const dayBlocked = useDaySubmitBlocked()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!scheduled) {
      if (!to) return setError("Choose the end date.")
      if (to < today) return setError("A rate cannot end in the past.")
      if (to <= rate.effectiveFrom)
        return setError("The end date must be after the rate starts.")
      if (rate.effectiveTo !== null && to >= rate.effectiveTo)
        return setError("The rate already ends before that date.")
    }
    setError(undefined)
    onSaving(true)
    await run(
      () => onSave(rate.id, scheduled ? undefined : to),
      "Could not change the rate."
    )
    onSaving(false)
  }

  return (
    <>
      <form
        id="fee-end-rate-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <p className="text-sm">
          LKR {formatAmount(rate.amount)} · {rate.gradeName ?? "All grades"} ·
          from {formatDisplayDate(rate.effectiveFrom)}
        </p>
        {scheduled ? null : (
          <Field
            id="rate-end"
            label="Ends on"
            required
            error={error}
            hint="The first day the rate no longer applies."
          >
            <Input
              id="rate-end"
              type="date"
              min={today}
              value={to}
              onChange={(event) => setTo(event.target.value)}
              disabled={saving}
              aria-invalid={error ? true : undefined}
            />
          </Field>
        )}
        <ServerError message={serverError} />
      </form>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="fee-end-rate-form"
          variant={scheduled ? "destructive" : "default"}
          disabled={saving || dayBlocked}
        >
          {saving ? "Saving…" : scheduled ? "Remove rate" : "End rate"}
        </Button>
      </DialogFooter>
    </>
  )
}

/* ---------- an installment plan ---------- */

export function PlanDialog({
  open,
  onOpenChange,
  plan,
  onSave,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The plan being edited, or none for a new one. */
  plan: InstallmentOptionRow | null
  onSave: (input: InstallmentInput | InstallmentEdit) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Frame
      open={open}
      onOpenChange={onOpenChange}
      saving={saving}
      title={plan ? "Edit installment plan" : "Add installment plan"}
      description="Invoices already issued keep the schedule they were made with."
    >
      <PlanForm
        key={plan?.id ?? "new"}
        plan={plan}
        onSaving={setSaving}
        onCancel={() => onOpenChange(false)}
        onClose={() => onOpenChange(false)}
        onSave={onSave}
      />
    </Frame>
  )
}

function PlanForm({
  plan,
  onSaving,
  onCancel,
  onClose,
  onSave,
}: {
  plan: InstallmentOptionRow | null
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onClose: () => void
  onSave: (input: InstallmentInput | InstallmentEdit) => Promise<void>
}) {
  const [form, setForm] = useState<PlanFormState>(() => planFormFrom(plan))
  // The plan as it was when the form opened: an edit is compared with what the person saw, not with a refreshed copy (an untouched name is never sent).
  const [opened] = useState(plan)
  const [errors, setErrors] = useState<PlanFormErrors>({})
  const { saving, serverError, run } = useSaver()

  function set(key: keyof PlanFormState, value: string) {
    setForm((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) =>
      previous[key] ? { ...previous, [key]: undefined } : previous
    )
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const parsed = opened ? parsePlanEdit(form, opened) : parsePlanForm(form)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    if (plan && Object.keys(parsed.input).length === 0) {
      onClose()
      return
    }
    setErrors({})
    onSaving(true)
    await run(
      () => onSave(parsed.input),
      "Could not save the installment plan."
    )
    onSaving(false)
  }

  return (
    <>
      <form
        id="fee-plan-form"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        onSubmit={submit}
        noValidate
      >
        <div className="sm:col-span-2">
          <Field id="plan-name" label="Plan name" required error={errors.name}>
            <Input
              id="plan-name"
              value={form.name}
              onChange={(event) => set("name", event.target.value)}
              disabled={saving}
              aria-invalid={errors.name ? true : undefined}
            />
          </Field>
        </div>
        <Field
          id="plan-count"
          label="Installments"
          required
          error={errors.installmentCount}
        >
          <Input
            id="plan-count"
            type="number"
            min={2}
            value={form.installmentCount}
            onChange={(event) => set("installmentCount", event.target.value)}
            disabled={saving}
            aria-invalid={errors.installmentCount ? true : undefined}
          />
        </Field>
        <Field
          id="plan-down"
          label="Down payment (%)"
          error={errors.downPaymentPercent}
        >
          <Input
            id="plan-down"
            inputMode="decimal"
            value={form.downPaymentPercent}
            onChange={(event) => set("downPaymentPercent", event.target.value)}
            disabled={saving}
            aria-invalid={errors.downPaymentPercent ? true : undefined}
          />
        </Field>
        <Field
          id="plan-interval"
          label="Days between installments"
          error={errors.intervalDays}
        >
          <Input
            id="plan-interval"
            type="number"
            min={1}
            value={form.intervalDays}
            onChange={(event) => set("intervalDays", event.target.value)}
            disabled={saving}
            aria-invalid={errors.intervalDays ? true : undefined}
          />
        </Field>
        <Field
          id="plan-surcharge"
          label="Surcharge (%)"
          error={errors.surchargePercent}
        >
          <Input
            id="plan-surcharge"
            inputMode="decimal"
            value={form.surchargePercent}
            onChange={(event) => set("surchargePercent", event.target.value)}
            disabled={saving}
            aria-invalid={errors.surchargePercent ? true : undefined}
          />
        </Field>
        <div className="sm:col-span-2">
          <ServerError message={serverError} />
        </div>
      </form>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" form="fee-plan-form" disabled={saving}>
          {saving ? "Saving…" : plan ? "Save changes" : "Add plan"}
        </Button>
      </DialogFooter>
    </>
  )
}
