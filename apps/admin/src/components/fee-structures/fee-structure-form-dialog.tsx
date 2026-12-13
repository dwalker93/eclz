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
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Switch } from "@workspace/ui/components/switch"
import { InfoIcon, ReceiptTextIcon } from "lucide-react"

import {
  emptyFeeForm,
  feeEditFrom,
  losesDefault,
  parseFeeEdit,
  parseFeeForm,
  type FeeEditErrors,
  type FeeEditState,
  type FeeFormErrors,
  type FeeFormState,
} from "@/hooks/fee-structures/fee-form"
import {
  billingTypeOptions,
  frequencyOptions,
  overdueActionOptions,
} from "@/hooks/fee-structures/fee-view"
import type {
  FeeStructureEdit,
  FeeStructureInput,
  FeeStructureRow,
  OverdueAction,
} from "@/hooks/fee-structures/types"
import type { FeeBillingType, FeeFrequency } from "@/lib/courses-data"

export type FeeCourseOption = {
  id: string
  label: string
  branchName: string
  grades: { id: string; name: string }[]
  intakes: { id: string; name: string }[]
  /** A program may have intakes (a class never does), so its fee scope can only be chosen once the intakes have loaded. */
  isProgram: boolean
  /** The course's current default fee option, if it has one (only one default per course). */
  defaultName: string | null
}

type FeeStructureFormDialogProps = {
  open: boolean
  /** The organization's day: the default and the lower limit of a new fee's first rate. */
  today: string
  onOpenChange: (open: boolean) => void
  /** The structure being edited, or none for a new one. */
  structure?: FeeStructureRow | null
  /** Draft or active courses: the ones that take a new fee option. */
  courses: FeeCourseOption[]
  coursesLoading?: boolean
  /** Why the course list could not load, with a way to try again. */
  coursesError?: string | null
  onRetryCourses?: () => void
  /** Intakes of programs: until they are ready, a program's fee scope cannot be chosen, so it cannot be submitted. */
  intakesStatus?: "ready" | "loading" | "failed"
  onRetryIntakes?: () => void
  /**
   * Saves a new structure (everything) or an edit (only what changed; never called when nothing changed). Rejects with an Error whose message is shown
   * in the dialog. On success the caller closes the dialog.
   */
  onSave: (input: FeeStructureInput | FeeStructureEdit) => Promise<void>
}

export function FeeStructureFormDialog({
  open,
  today,
  onOpenChange,
  structure,
  courses,
  coursesLoading,
  coursesError,
  onRetryCourses,
  intakesStatus = "ready",
  onRetryIntakes,
  onSave,
}: FeeStructureFormDialogProps) {
  const [saving, setSaving] = useState(false)
  const isEdit = Boolean(structure)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A save in flight cannot be dismissed (Escape, overlay, Close).
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ReceiptTextIcon className="size-4" aria-hidden="true" />
            {isEdit ? "Edit fee structure" : "Add fee structure"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Change the fee's name, billing, default and overdue settings. Amounts change by adding a dated rate from the fee's details."
              : "Add a fee option to a course or class, with its first rate."}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the structure's current values. */}
        {open ? (
          structure ? (
            <EditForm
              key={structure.id}
              structure={structure}
              saving={saving}
              setSaving={setSaving}
              onCancel={() => onOpenChange(false)}
              onClose={() => onOpenChange(false)}
              onSave={onSave}
            />
          ) : (
            <CreateForm
              today={today}
              courses={courses}
              coursesLoading={Boolean(coursesLoading)}
              coursesError={coursesError ?? null}
              onRetryCourses={onRetryCourses}
              intakesStatus={intakesStatus}
              onRetryIntakes={onRetryIntakes}
              saving={saving}
              setSaving={setSaving}
              onCancel={() => onOpenChange(false)}
              onSave={onSave}
            />
          )
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

export function Field({
  id,
  label,
  required,
  optional,
  error,
  hint,
  children,
}: {
  id: string
  label: string
  required?: boolean
  optional?: boolean
  error?: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>
        <span>
          {label}
          {required ? (
            <span className="ml-0.5 text-destructive" aria-hidden="true">
              *
            </span>
          ) : null}
          {optional ? (
            <span className="ml-1 text-xs font-normal text-muted-foreground">
              (optional)
            </span>
          ) : null}
        </span>
      </Label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  )
}

export function SelectField<T extends string>({
  id,
  value,
  options,
  disabled,
  placeholder,
  invalid,
  required,
  onChange,
}: {
  id: string
  value: T
  options: { value: T; label: string }[]
  disabled?: boolean
  placeholder?: string
  invalid?: boolean
  required?: boolean
  onChange: (value: T) => void
}) {
  return (
    <Select
      items={options}
      value={value}
      disabled={disabled}
      onValueChange={(next) => onChange((next ?? "") as T)}
    >
      <SelectTrigger
        id={id}
        className="w-full"
        aria-invalid={invalid ? true : undefined}
        aria-required={required ? true : undefined}
        aria-describedby={invalid ? `${id}-error` : undefined}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function ServerError({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  ) : null
}

function CreateForm({
  today,
  courses,
  coursesLoading,
  coursesError,
  onRetryCourses,
  intakesStatus,
  onRetryIntakes,
  saving,
  setSaving,
  onCancel,
  onSave,
}: {
  today: string
  courses: FeeCourseOption[]
  coursesLoading: boolean
  coursesError: string | null
  onRetryCourses?: () => void
  intakesStatus: "ready" | "loading" | "failed"
  onRetryIntakes?: () => void
  saving: boolean
  setSaving: (saving: boolean) => void
  onCancel: () => void
  onSave: (input: FeeStructureInput | FeeStructureEdit) => Promise<void>
}) {
  const dayBlocked = useDaySubmitBlocked()
  const [form, setForm] = useState<FeeFormState>(() => emptyFeeForm(today))
  const [errors, setErrors] = useState<FeeFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  // The state flips too late to stop a fast second click (names are not unique); this does not.
  const inFlight = useRef(false)
  const recurring = form.billingType === "recurring"
  const course = courses.find((c) => c.id === form.courseId)
  const intakesPending = Boolean(course?.isProgram) && intakesStatus !== "ready"

  function set<K extends keyof FeeFormState>(key: K, value: FeeFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) =>
      previous[key as keyof FeeFormErrors]
        ? { ...previous, [key]: undefined }
        : previous
    )
  }

  function setPlan(key: keyof FeeFormState["plan"], value: string) {
    setForm((previous) => ({
      ...previous,
      plan: { ...previous.plan, [key]: value },
    }))
    setErrors((previous) =>
      previous.plan?.[key]
        ? { ...previous, plan: { ...previous.plan, [key]: undefined } }
        : previous
    )
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    if (intakesPending) return
    const parsed = parseFeeForm(form, today)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    setErrors({})
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    try {
      await onSave(parsed.input)
    } catch (error) {
      setServerError(
        error instanceof Error
          ? error.message
          : "Could not save the fee structure."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  const courseOptions = courses.map((c) => ({
    value: c.id,
    label: `${c.label} · ${c.branchName}`,
  }))
  const intakeOptions = [
    { value: "", label: "Whole course (every intake)" },
    ...(course?.intakes ?? []).map((i) => ({ value: i.id, label: i.name })),
  ]
  const gradeOptions = [
    { value: "", label: "All grades" },
    ...(course?.grades ?? []).map((g) => ({ value: g.id, label: g.name })),
  ]
  const plan = errors.plan ?? {}

  return (
    <>
      <form
        id="fee-structure-form"
        className="flex flex-col gap-4"
        onSubmit={handleSubmit}
        noValidate
      >
        <Field
          id="fee-course"
          label="Course or class"
          required
          error={errors.courseId}
          hint="Only draft or active courses take a new fee option."
        >
          {courses.length === 0 ? (
            <p
              id="fee-course"
              className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
            >
              {coursesError ? (
                <>
                  Could not load the courses: {coursesError}{" "}
                  {onRetryCourses ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onRetryCourses}
                    >
                      Retry
                    </Button>
                  ) : null}
                </>
              ) : coursesLoading ? (
                "Loading courses…"
              ) : (
                "No course can take a fee option yet. Create a program or classes first."
              )}
            </p>
          ) : (
            <SelectField
              id="fee-course"
              value={form.courseId}
              options={courseOptions}
              disabled={saving}
              placeholder="Choose a course"
              invalid={Boolean(errors.courseId)}
              onChange={(value) => {
                setForm((previous) => ({
                  ...previous,
                  courseId: value,
                  intakeId: "",
                  rateGradeId: "",
                }))
                setErrors((previous) => ({ ...previous, courseId: undefined }))
              }}
            />
          )}
        </Field>

        {intakesPending ? (
          <p
            role={intakesStatus === "failed" ? "alert" : "status"}
            className="flex flex-wrap items-center gap-2 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
          >
            {intakesStatus === "failed"
              ? "Could not load this program's intakes, so the fee cannot be scoped yet."
              : "Loading this program's intakes…"}
            {intakesStatus === "failed" && onRetryIntakes ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onRetryIntakes}
              >
                Retry
              </Button>
            ) : null}
          </p>
        ) : null}

        {course && course.intakes.length > 0 ? (
          <Field
            id="fee-intake"
            label="Applies to"
            hint="Limit the option to one intake, or leave it for the whole course."
          >
            <SelectField
              id="fee-intake"
              value={form.intakeId}
              options={intakeOptions}
              disabled={saving}
              onChange={(value) => set("intakeId", value)}
            />
          </Field>
        ) : null}

        <Field id="fee-name" label="Fee name" required error={errors.name}>
          <Input
            id="fee-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="e.g. Monthly fee"
            disabled={saving}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "fee-name-error" : undefined}
          />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="fee-billing" label="Billing type" required>
            <SelectField<FeeBillingType>
              id="fee-billing"
              value={form.billingType}
              options={billingTypeOptions}
              disabled={saving}
              onChange={(value) => {
                setForm((previous) => ({
                  ...previous,
                  billingType: value,
                  offerInstallments: false,
                  accessDurationMonths: "",
                }))
              }}
            />
          </Field>
          {recurring ? (
            <Field id="fee-frequency" label="Frequency" required>
              <SelectField<FeeFrequency>
                id="fee-frequency"
                value={form.frequency}
                options={frequencyOptions}
                disabled={saving}
                onChange={(value) => set("frequency", value)}
              />
            </Field>
          ) : (
            <Field
              id="fee-access"
              label="Access (months)"
              optional
              error={errors.accessDurationMonths}
              hint="Leave blank for lifetime access."
            >
              <Input
                id="fee-access"
                type="number"
                min={1}
                value={form.accessDurationMonths}
                onChange={(event) =>
                  set("accessDurationMonths", event.target.value)
                }
                placeholder="e.g. 6"
                disabled={saving}
                aria-invalid={errors.accessDurationMonths ? true : undefined}
              />
            </Field>
          )}
        </div>

        <fieldset className="flex flex-col gap-3 rounded-lg border p-4">
          <legend className="px-1 text-sm font-medium">First rate</legend>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field
              id="fee-amount"
              label="Amount (LKR)"
              required
              error={errors.rateAmount}
            >
              <Input
                id="fee-amount"
                inputMode="decimal"
                value={form.rateAmount}
                onChange={(event) => set("rateAmount", event.target.value)}
                placeholder="e.g. 1500"
                disabled={saving}
                aria-invalid={errors.rateAmount ? true : undefined}
                aria-describedby={
                  errors.rateAmount ? "fee-amount-error" : undefined
                }
              />
            </Field>
            <Field id="fee-rate-grade" label="Grade">
              <SelectField
                id="fee-rate-grade"
                value={form.rateGradeId}
                options={gradeOptions}
                disabled={saving}
                onChange={(value) => set("rateGradeId", value)}
              />
            </Field>
            <Field
              id="fee-from"
              label="Effective from"
              required
              error={errors.rateFrom}
            >
              <Input
                id="fee-from"
                type="date"
                min={today}
                value={form.rateFrom}
                onChange={(event) => set("rateFrom", event.target.value)}
                disabled={saving}
                aria-invalid={errors.rateFrom ? true : undefined}
              />
            </Field>
          </div>
          <p className="text-xs text-muted-foreground">
            “All grades” is the price anyone enrolled in this class pays unless
            a grade has its own rate. The rate starts today or later.
          </p>
        </fieldset>

        {!recurring ? (
          <fieldset className="flex flex-col gap-3 rounded-lg border p-4">
            <legend className="px-1 text-sm font-medium">Installments</legend>
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="fee-offer-installments" className="text-sm">
                Offer an installment plan
              </Label>
              <Switch
                id="fee-offer-installments"
                checked={form.offerInstallments}
                disabled={saving}
                onCheckedChange={(checked) =>
                  set("offerInstallments", Boolean(checked))
                }
              />
            </div>
            {form.offerInstallments ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  id="fee-plan-name"
                  label="Plan name"
                  required
                  error={plan.name}
                >
                  <Input
                    id="fee-plan-name"
                    value={form.plan.name}
                    onChange={(event) => setPlan("name", event.target.value)}
                    disabled={saving}
                    aria-invalid={plan.name ? true : undefined}
                  />
                </Field>
                <Field
                  id="fee-plan-count"
                  label="Installments"
                  required
                  error={plan.installmentCount}
                >
                  <Input
                    id="fee-plan-count"
                    type="number"
                    min={2}
                    value={form.plan.installmentCount}
                    onChange={(event) =>
                      setPlan("installmentCount", event.target.value)
                    }
                    disabled={saving}
                    aria-invalid={plan.installmentCount ? true : undefined}
                  />
                </Field>
                <Field
                  id="fee-plan-down"
                  label="Down payment (%)"
                  error={plan.downPaymentPercent}
                >
                  <Input
                    id="fee-plan-down"
                    inputMode="decimal"
                    value={form.plan.downPaymentPercent}
                    onChange={(event) =>
                      setPlan("downPaymentPercent", event.target.value)
                    }
                    disabled={saving}
                    aria-invalid={plan.downPaymentPercent ? true : undefined}
                  />
                </Field>
                <Field
                  id="fee-plan-interval"
                  label="Days between installments"
                  error={plan.intervalDays}
                >
                  <Input
                    id="fee-plan-interval"
                    type="number"
                    min={1}
                    value={form.plan.intervalDays}
                    onChange={(event) =>
                      setPlan("intervalDays", event.target.value)
                    }
                    disabled={saving}
                    aria-invalid={plan.intervalDays ? true : undefined}
                  />
                </Field>
                <Field
                  id="fee-plan-surcharge"
                  label="Surcharge (%)"
                  error={plan.surchargePercent}
                >
                  <Input
                    id="fee-plan-surcharge"
                    inputMode="decimal"
                    value={form.plan.surchargePercent}
                    onChange={(event) =>
                      setPlan("surchargePercent", event.target.value)
                    }
                    disabled={saving}
                    aria-invalid={plan.surchargePercent ? true : undefined}
                  />
                </Field>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                More plans can be added later from the fee's details.
              </p>
            )}
          </fieldset>
        ) : null}

        <OverdueFields
          grace={form.overdueGraceDays}
          action={form.overdueAction}
          graceError={errors.overdueGraceDays}
          disabled={saving}
          onGrace={(value) => set("overdueGraceDays", value)}
          onAction={(value) => set("overdueAction", value)}
        />

        <div className="flex items-start justify-between gap-3 rounded-md border px-3 py-2.5">
          <div className="flex flex-col gap-0.5">
            <Label htmlFor="fee-default" className="text-sm">
              Make this the default
            </Label>
            <p className="text-xs text-muted-foreground">
              New enrolments get the default automatically. A course has one
              default.
              {form.isDefault && course?.defaultName
                ? ` “${course.defaultName}” stops being the default.`
                : ""}
            </p>
          </div>
          <Switch
            id="fee-default"
            checked={form.isDefault}
            disabled={saving}
            onCheckedChange={(checked) => set("isDefault", Boolean(checked))}
          />
        </div>

        <ServerError message={serverError} />
      </form>

      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="fee-structure-form"
          disabled={
            saving || dayBlocked || courses.length === 0 || intakesPending
          }
        >
          {saving ? "Saving…" : "Add fee structure"}
        </Button>
      </DialogFooter>
    </>
  )
}

function OverdueFields({
  grace,
  action,
  graceError,
  disabled,
  onGrace,
  onAction,
}: {
  grace: string
  action: OverdueAction | ""
  graceError?: string
  disabled: boolean
  onGrace: (value: string) => void
  onAction: (value: OverdueAction | "") => void
}) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field
        id="fee-grace"
        label="Overdue grace (days)"
        optional
        error={graceError}
        hint="Blank follows the organization's setting."
      >
        <Input
          id="fee-grace"
          type="number"
          min={0}
          value={grace}
          onChange={(event) => onGrace(event.target.value)}
          placeholder="e.g. 7"
          disabled={disabled}
          aria-invalid={graceError ? true : undefined}
        />
      </Field>
      <Field id="fee-overdue-action" label="When overdue">
        <SelectField<OverdueAction | "">
          id="fee-overdue-action"
          value={action}
          options={
            overdueActionOptions as {
              value: OverdueAction | ""
              label: string
            }[]
          }
          disabled={disabled}
          onChange={onAction}
        />
      </Field>
    </div>
  )
}

function EditForm({
  structure,
  saving,
  setSaving,
  onCancel,
  onClose,
  onSave,
}: {
  structure: FeeStructureRow
  saving: boolean
  setSaving: (saving: boolean) => void
  onCancel: () => void
  onClose: () => void
  onSave: (input: FeeStructureInput | FeeStructureEdit) => Promise<void>
}) {
  const [form, setForm] = useState<FeeEditState>(() => feeEditFrom(structure))
  // The structure as it was when the form opened. A refresh may bring a newer name or setting; the edit is compared with what the person saw, so a field
  // they did not touch is never sent and cannot overwrite someone else's change.
  const [opened] = useState(structure)
  const [errors, setErrors] = useState<FeeEditErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const inFlight = useRef(false)
  const recurring = form.billingType === "recurring"
  const locked = structure.activeEnrollments > 0

  function set<K extends keyof FeeEditState>(key: K, value: FeeEditState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) =>
      previous[key] ? { ...previous, [key]: undefined } : previous
    )
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const parsed = parseFeeEdit(form, opened)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    if (Object.keys(parsed.input).length === 0) {
      onClose()
      return
    }
    setErrors({})
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    try {
      await onSave(parsed.input)
    } catch (error) {
      setServerError(
        error instanceof Error
          ? error.message
          : "Could not save the fee structure."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <form
        id="fee-structure-form"
        className="flex flex-col gap-4"
        onSubmit={handleSubmit}
        noValidate
      >
        <Field
          id="fee-course"
          label="Course or class"
          hint="A fee option stays with its course."
        >
          <Input
            id="fee-course"
            value={`${structure.course.name} · ${structure.branch.name}${structure.intake ? ` · ${structure.intake.name}` : ""}`}
            readOnly
            disabled
          />
        </Field>

        <Field id="fee-name" label="Fee name" required error={errors.name}>
          <Input
            id="fee-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            disabled={saving}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "fee-name-error" : undefined}
          />
        </Field>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            id="fee-billing"
            label="Billing type"
            hint={
              locked
                ? `${structure.activeEnrollments} active enrolment${structure.activeEnrollments === 1 ? " uses" : "s use"} this option, so billing cannot change. Add a new option instead.`
                : undefined
            }
          >
            <SelectField<FeeBillingType>
              id="fee-billing"
              value={form.billingType}
              options={billingTypeOptions}
              disabled={saving || locked}
              onChange={(value) => set("billingType", value)}
            />
          </Field>
          {recurring ? (
            <Field id="fee-frequency" label="Frequency">
              <SelectField<FeeFrequency>
                id="fee-frequency"
                value={form.frequency}
                options={frequencyOptions}
                disabled={saving || locked}
                onChange={(value) => set("frequency", value)}
              />
            </Field>
          ) : (
            <Field
              id="fee-access"
              label="Access (months)"
              optional
              error={errors.accessDurationMonths}
              hint="Leave blank for lifetime access."
            >
              <Input
                id="fee-access"
                type="number"
                min={1}
                value={form.accessDurationMonths}
                onChange={(event) =>
                  set("accessDurationMonths", event.target.value)
                }
                disabled={saving}
                aria-invalid={errors.accessDurationMonths ? true : undefined}
              />
            </Field>
          )}
        </div>

        <OverdueFields
          grace={form.overdueGraceDays}
          action={form.overdueAction}
          graceError={errors.overdueGraceDays}
          disabled={saving}
          onGrace={(value) => set("overdueGraceDays", value)}
          onAction={(value) => set("overdueAction", value)}
        />

        <div className="flex flex-col gap-3 rounded-md border px-3 py-2.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="fee-active" className="text-sm">
                Active
              </Label>
              <p className="text-xs text-muted-foreground">
                An inactive option cannot be chosen for new enrolments, and
                cannot be the default.
              </p>
              {losesDefault(form, opened) ? (
                <p
                  role="status"
                  className="text-xs text-amber-700 dark:text-amber-400"
                >
                  This is the default for its course. Once inactive it stops
                  being the default. New enrolments then use another default
                  that applies to their intake, or the only active option
                  available to their intake if exactly one applies; otherwise
                  a fee has to be chosen at enrolment.
                </p>
              ) : null}
            </div>
            <Switch
              id="fee-active"
              checked={form.isActive}
              disabled={saving}
              onCheckedChange={(checked) => {
                const next = Boolean(checked)
                setForm((previous) => ({
                  ...previous,
                  isActive: next,
                  isDefault: next ? previous.isDefault : false,
                }))
              }}
            />
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="fee-default" className="text-sm">
                Default
              </Label>
              <p className="text-xs text-muted-foreground">
                New enrolments get the default automatically. Making this the
                default replaces the course's current one.
              </p>
              {errors.isDefault ? (
                <p className="text-xs text-destructive">{errors.isDefault}</p>
              ) : null}
            </div>
            <Switch
              id="fee-default"
              checked={form.isDefault}
              disabled={saving || !form.isActive}
              onCheckedChange={(checked) => set("isDefault", Boolean(checked))}
            />
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Amounts are not edited here. Add a new rate with a start date from
            the fee's details; invoices already issued never change.
          </span>
        </div>

        <ServerError message={serverError} />
      </form>

      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" form="fee-structure-form" disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </DialogFooter>
    </>
  )
}
