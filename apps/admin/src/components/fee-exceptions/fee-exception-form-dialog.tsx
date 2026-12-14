"use client"

import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
import { useQuery } from "@tanstack/react-query"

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
import { PercentIcon, SearchIcon, XIcon } from "lucide-react"

import {
  Field,
  SelectField,
  ServerError,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
import {
  alternateOptions,
  eligibleEnrollments,
  emptyForm,
  enrollmentLabel,
  noAlternateReason,
  toCreateInput,
  validateForm,
  type FeeExceptionForm,
  type FeeExceptionFormErrors,
} from "@/hooks/fee-exceptions/fee-exception-form"
import {
  discountTypeLabels,
  kindLabels,
} from "@/hooks/fee-exceptions/fee-exception-view"
import { feeExceptionKeys } from "@/hooks/fee-exceptions/keys"
import type {
  FeeExceptionPickerEnrollment,
  FeeExceptionPickerStudent,
} from "@/hooks/fee-exceptions/types"
import { useCreateFeeException } from "@/hooks/fee-exceptions/use-fee-exception-mutations"
import { useFeeStructures } from "@/hooks/fee-structures/use-fee-structures"
import { useDaySubmitBlocked } from "@/hooks/organization/use-organization-day"
import { api, ApiError } from "@/lib/api-client"

type FeeExceptionFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (message: string) => void
}

/** The add dialog: a save in flight cannot be dismissed, and the body is mounted only while open so every opening starts fresh. */
export function FeeExceptionFormDialog({
  open,
  onOpenChange,
  onSaved,
}: FeeExceptionFormDialogProps) {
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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PercentIcon className="size-4" aria-hidden="true" />
            Add fee exception
          </DialogTitle>
          <DialogDescription>
            A discount or an alternate fee option for one enrolment. It applies
            from the start date; invoices already issued never change.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <OrganizationDayGate>
            {(today) => (
              <ExceptionForm
                today={today}
                onSaving={setSaving}
                onCancel={() => onOpenChange(false)}
                onSaved={(message) => {
                  onOpenChange(false)
                  onSaved(message)
                }}
              />
            )}
          </OrganizationDayGate>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/**
 * Students whose name or number matches and who have an active enrolment in a branch the caller may override fees in: asked only once there is something
 * to look for. This is the fee exceptions' own lookup, so it needs `fees.override` and nothing else (not `students.read`).
 */
function useStudentSearch(term: string) {
  return useQuery({
    queryKey: feeExceptionKeys.pickStudents(term),
    enabled: term.length >= 2,
    queryFn: ({ signal }) =>
      api<{ students: FeeExceptionPickerStudent[] }>(
        `/admin/fee-exceptions/students?${new URLSearchParams({ q: term, limit: "8" })}`,
        { signal }
      ),
  })
}

/** The student's active enrolments in those branches, asked only once a student is chosen. */
function useEnrollmentsOf(studentId: string) {
  return useQuery({
    queryKey: feeExceptionKeys.pickEnrollments(studentId),
    enabled: studentId !== "",
    queryFn: ({ signal }) =>
      api<{ enrollments: FeeExceptionPickerEnrollment[] }>(
        `/admin/fee-exceptions/enrollments?${new URLSearchParams({ studentId })}`,
        { signal }
      ).then((r) => r.enrollments),
  })
}

function ExceptionForm({
  today,
  onSaving,
  onCancel,
  onSaved,
}: {
  /** The organization's day, from the settings (the form never starts without it). */
  today: string
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onSaved: (message: string) => void
}) {
  const [form, setForm] = useState<FeeExceptionForm>(() => emptyForm(today))
  const [studentName, setStudentName] = useState("")
  const [input, setInput] = useState("")
  const [term, setTerm] = useState("")
  const [errors, setErrors] = useState<FeeExceptionFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const dayBlocked = useDaySubmitBlocked()
  const create = useCreateFeeException()

  // Wait for a pause in typing before looking students up.
  useEffect(() => {
    const t = window.setTimeout(() => setTerm(input.trim()), 300)
    return () => window.clearTimeout(t)
  }, [input])

  const students = useStudentSearch(form.studentId ? "" : term)
  const enrollments = useEnrollmentsOf(form.studentId)
  const structures = useFeeStructures()
  const eligible = eligibleEnrollments(enrollments.data)
  const enrollment = eligible.find((e) => e.id === form.enrollmentId)
  const alternates = alternateOptions(structures.data, enrollment)
  const alternateReason = noAlternateReason(structures.data, enrollment)

  // A student with one active enrolment needs no choosing.
  useEffect(() => {
    if (form.studentId && !form.enrollmentId && eligible.length === 1)
      setForm((p) => ({ ...p, enrollmentId: eligible[0]!.id }))
  }, [form.studentId, form.enrollmentId, eligible])

  function set<K extends keyof FeeExceptionForm>(
    key: K,
    value: FeeExceptionForm[K]
  ) {
    setForm((p) => ({ ...p, [key]: value }))
    setServerError(null)
    setErrors((p) => (p[key as keyof FeeExceptionFormErrors] ? { ...p, [key]: undefined } : p))
  }

  function chooseStudent(id: string, name: string) {
    setStudentName(name)
    setServerError(null)
    setForm((p) => ({ ...p, studentId: id, enrollmentId: "", alternateFeeStructureId: "" }))
    setErrors((p) => ({ ...p, studentId: undefined, enrollmentId: undefined }))
    setInput("")
    setTerm("")
  }

  function clearStudent() {
    setStudentName("")
    setServerError(null)
    setForm((p) => ({ ...p, studentId: "", enrollmentId: "", alternateFeeStructureId: "" }))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    setServerError(null)
    const found = validateForm(form)
    if (Object.keys(found).length > 0) {
      setErrors(found)
      return
    }
    setErrors({})
    inFlight.current = true
    setSaving(true)
    onSaving(true)
    try {
      await create.mutateAsync(toCreateInput(form))
      onSaved(`Fee exception added for ${studentName}.`)
    } catch (error) {
      setServerError(
        error instanceof ApiError || error instanceof Error
          ? error.message
          : "Could not add the exception."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
      onSaving(false)
    }
  }

  // The results belong to `term`, which trails what is typed by the debounce: until they match, nothing from the last search is offered.
  const searching = !form.studentId && input.trim().length >= 2
  const resultsCurrent = input.trim() === term
  const found = students.data?.students ?? []

  return (
    <>
      <form
        id="fee-exception-form"
        className="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <Field
          id="fex-student"
          label="Student"
          required
          error={errors.studentId}
          hint="Search by name or student number."
        >
          {form.studentId ? (
            <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-sm">
              <span className="truncate font-medium">{studentName}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={clearStudent}
                disabled={saving}
                aria-label="Choose a different student"
              >
                <XIcon />
              </Button>
            </div>
          ) : (
            <>
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="fex-student"
                  type="search"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="Type at least two letters"
                  disabled={saving}
                  className="pl-8"
                  aria-invalid={errors.studentId ? true : undefined}
                  aria-describedby={errors.studentId ? "fex-student-error" : undefined}
                />
              </div>
              {searching ? (
                !resultsCurrent ? (
                  <p role="status" className="text-xs text-muted-foreground">
                    Searching…
                  </p>
                ) : students.isError ? (
                  <p role="alert" className="text-xs text-destructive">
                    Could not search students. {students.error.message}
                  </p>
                ) : students.isPending ? (
                  <p role="status" className="text-xs text-muted-foreground">
                    Searching…
                  </p>
                ) : found.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No student matches &ldquo;{term}&rdquo;.
                  </p>
                ) : (
                  <ul
                    aria-label="Matching students"
                    className="flex max-h-44 flex-col overflow-y-auto rounded-md border"
                  >
                    {found.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          onClick={() => chooseStudent(s.id, s.fullName)}
                          className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-muted focus-visible:bg-muted focus-visible:outline-none"
                        >
                          <span className="truncate font-medium">{s.fullName}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {s.studentNo}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )
              ) : null}
            </>
          )}
        </Field>

        {form.studentId ? (
          enrollments.isError ? (
            <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
              <span>Could not load the enrolments. {enrollments.error.message}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void enrollments.refetch()}>
                Try again
              </Button>
            </div>
          ) : enrollments.isPending ? (
            <p role="status" className="text-sm text-muted-foreground">
              Loading the student&apos;s enrolments…
            </p>
          ) : eligible.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              This student has no active enrolment you can see, so there is
              nothing to attach an exception to.
            </p>
          ) : (
            <Field id="fex-enrolment" label="Enrolment" required error={errors.enrollmentId}>
              <SelectField
                id="fex-enrolment"
                value={form.enrollmentId}
                options={eligible.map((e) => ({ value: e.id, label: enrollmentLabel(e) }))}
                placeholder="Select an enrolment"
                disabled={saving}
                invalid={Boolean(errors.enrollmentId)}
                required
                onChange={(value) => {
                  set("enrollmentId", value)
                  set("alternateFeeStructureId", "")
                }}
              />
            </Field>
          )
        ) : null}

        <Field id="fex-kind" label="Kind" required>
          <SelectField
            id="fex-kind"
            value={form.kind}
            options={[
              { value: "discount", label: kindLabels.discount },
              { value: "alternate_option", label: kindLabels.alternate_option },
            ]}
            disabled={saving}
            onChange={(value) => set("kind", value)}
          />
        </Field>

        {form.kind === "alternate_option" ? (
          <Field
            id="fex-alternate"
            label="Alternate fee option"
            required
            error={errors.alternateFeeStructureId}
            hint={
              structures.isPending
                ? undefined
                : (alternateReason ??
                  "Another active recurring option of the same class on the same billing cycle.")
            }
          >
            {structures.isError ? (
              <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
                <span>Could not load the fee options. {structures.error.message}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => void structures.refetch()}>
                  Try again
                </Button>
              </div>
            ) : structures.isPending ? (
              <p role="status" className="text-sm text-muted-foreground">
                Loading the fee options…
              </p>
            ) : (
              <SelectField
                id="fex-alternate"
                value={form.alternateFeeStructureId}
                options={alternates.map((s) => ({ value: s.id, label: s.name }))}
                placeholder={
                  !enrollment
                    ? "Choose the enrolment first"
                    : alternates.length === 0
                      ? "No option available"
                      : "Select an alternate fee option"
                }
                disabled={saving || !enrollment || alternates.length === 0}
                invalid={Boolean(errors.alternateFeeStructureId)}
                required
                onChange={(value) => set("alternateFeeStructureId", value)}
              />
            )}
          </Field>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="fex-discount-type" label="Discount type" required>
              <SelectField
                id="fex-discount-type"
                value={form.discountType}
                options={[
                  { value: "percent", label: discountTypeLabels.percent },
                  { value: "fixed", label: discountTypeLabels.fixed },
                ]}
                disabled={saving}
                onChange={(value) => set("discountType", value)}
              />
            </Field>
            <Field
              id="fex-discount-value"
              label={form.discountType === "percent" ? "Percentage" : "Amount (LKR)"}
              required
              error={errors.discountValue}
              hint={
                form.discountType === "percent"
                  ? "Above 0 and up to 100. Taken off the fee item on each invoice."
                  : "Taken off the fee item on each invoice, never below zero."
              }
            >
              <Input
                id="fex-discount-value"
                inputMode="decimal"
                value={form.discountValue}
                onChange={(event) => set("discountValue", event.target.value)}
                disabled={saving}
                aria-invalid={errors.discountValue ? true : undefined}
                aria-describedby={errors.discountValue ? "fex-discount-value-error" : undefined}
              />
            </Field>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="fex-from" label="Effective from" required error={errors.effectiveFrom}>
            <Input
              id="fex-from"
              type="date"
              value={form.effectiveFrom}
              onChange={(event) => set("effectiveFrom", event.target.value)}
              disabled={saving}
              aria-invalid={errors.effectiveFrom ? true : undefined}
              aria-describedby={errors.effectiveFrom ? "fex-from-error" : undefined}
            />
          </Field>
          <Field
            id="fex-to"
            label="Effective to"
            optional
            error={errors.effectiveTo}
            hint="The first day it no longer applies. Leave empty for open-ended."
          >
            <Input
              id="fex-to"
              type="date"
              value={form.effectiveTo}
              onChange={(event) => set("effectiveTo", event.target.value)}
              disabled={saving}
              aria-invalid={errors.effectiveTo ? true : undefined}
              aria-describedby={errors.effectiveTo ? "fex-to-error" : undefined}
            />
          </Field>
        </div>

        <Field
          id="fex-reason"
          label="Reason"
          required
          error={errors.reason}
          hint="Stays on the audit trail."
        >
          <Textarea
            id="fex-reason"
            value={form.reason}
            onChange={(event) => set("reason", event.target.value)}
            placeholder="e.g. Sibling concession approved for two terms"
            disabled={saving}
            aria-invalid={errors.reason ? true : undefined}
            aria-describedby={errors.reason ? "fex-reason-error" : undefined}
          />
        </Field>

        <ServerError message={serverError} />
      </form>
      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="fee-exception-form"
          disabled={saving || dayBlocked}
        >
          {saving ? "Saving…" : "Add exception"}
        </Button>
      </DialogFooter>
    </>
  )
}

