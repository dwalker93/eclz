"use client"

import { useEffect, useRef, useState } from "react"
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
import { InfoIcon } from "lucide-react"

import { useBranches } from "@/hooks/branches/use-branches"
import {
  emptyProgramForm,
  isCalendarDay,
  parseProgramForm,
} from "@/hooks/courses/program-form"
import type {
  ProgramFormErrors,
  ProgramFormState,
} from "@/hooks/courses/program-form"
import type { ProgramInput } from "@/hooks/courses/types"
import { useLecturers } from "@/hooks/lecturers/use-lecturers"
import { useSubjects } from "@/hooks/subjects/use-subjects"
import {
  deliveryModeLabels,
  learningModeLabels,
  type DeliveryMode,
  type LearningMode,
} from "@/lib/courses-data"

const deliveryOptions = (Object.keys(deliveryModeLabels) as DeliveryMode[]).map(
  (value) => ({ value, label: deliveryModeLabels[value] })
)

const learningOptions = (Object.keys(learningModeLabels) as LearningMode[]).map(
  (value) => ({ value, label: learningModeLabels[value] })
)

const statusOptions = [
  { value: "draft", label: "Draft" },
  { value: "active", label: "Active" },
]

/** The teacher select's value for "no teacher yet" (a select cannot hold an empty value). */
const NO_TEACHER = "none"

type CourseProgramDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Creates the program; rejects with an Error whose message is shown in the dialog. On success the caller closes the dialog. */
  onCreate: (input: ProgramInput) => Promise<void>
}

export function CourseProgramDialog({
  open,
  onOpenChange,
  onCreate,
}: CourseProgramDialogProps) {
  const [saving, setSaving] = useState(false)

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
          <DialogTitle>Create program</DialogTitle>
          <DialogDescription>
            A program with its intake and default fee, made in one step.
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while the dialog is open, so every opening starts from a clean form and fresh lists. */}
        {open ? (
          <ProgramForm
            saving={saving}
            setSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onCreate={onCreate}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function ProgramForm({
  saving,
  setSaving,
  onCancel,
  onCreate,
}: {
  saving: boolean
  setSaving: (saving: boolean) => void
  onCancel: () => void
  onCreate: (input: ProgramInput) => Promise<void>
}) {
  const branches = useBranches()
  const subjects = useSubjects()
  const lecturers = useLecturers()
  const [form, setForm] = useState<ProgramFormState>(() => emptyProgramForm())
  const [errors, setErrors] = useState<ProgramFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  // Names are not unique, so a double submit would make two programs: the state flips too late to stop a fast second click, this does not.
  const inFlight = useRef(false)

  const activeBranches = (branches.data ?? []).filter((b) => b.isActive)
  const subjectRows = subjects.data ?? []
  const lecturerRows = lecturers.data?.lecturers ?? []
  // Options that have never loaded hide the fields and block Create. A refresh that failed while options are on screen keeps the draft usable.
  const lists = [branches, subjects, lecturers]
  const loading = lists.some((q) => q.isPending)
  const loadFailed = lists.some((q) => q.isError && q.data === undefined)
  const refreshFailed = lists.some((q) => q.isError && q.data !== undefined)

  // Start on the default branch (or the only one) once the list is here, unless the person already chose.
  const startBranchId =
    (
      activeBranches.find((b) => b.isDefault) ??
      (activeBranches.length === 1 ? activeBranches[0] : undefined)
    )?.id ?? ""
  useEffect(() => {
    if (!startBranchId) return
    setForm((prev) =>
      prev.branchId ? prev : { ...prev, branchId: startBranchId }
    )
  }, [startBranchId])

  function set<K extends keyof ProgramFormState>(
    key: K,
    value: ProgramFormState[K]
  ) {
    setServerError(null)
    setForm((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev))
  }

  // Only teachers who teach at the chosen branch are offered (the server holds the same rule); a teacher of another branch is dropped on a branch change.
  const teachersHere = lecturerRows.filter((l) =>
    l.branches.some((b) => b.id === form.branchId)
  )
  function chooseBranch(branchId: string) {
    setServerError(null)
    setForm((prev) => ({
      ...prev,
      branchId,
      lecturerId: lecturerRows.some(
        (l) =>
          l.id === prev.lecturerId && l.branches.some((b) => b.id === branchId)
      )
        ? prev.lecturerId
        : "",
    }))
    setErrors((prev) => ({ ...prev, branchId: undefined }))
  }

  const branchOptions = activeBranches.map((b) => ({
    value: b.id,
    label: b.name,
  }))
  const subjectOptions = subjectRows.map((s) => ({
    value: s.id,
    label: s.name,
  }))
  const teacherOptions = [
    { value: NO_TEACHER, label: "No teacher yet" },
    ...teachersHere.map((l) => ({ value: l.id, label: l.fullName })),
  ]
  const subjectName =
    subjectRows.find((s) => s.id === form.subjectId)?.name ?? "Subject"
  const scheduled = form.learningMode === "scheduled"

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const parsed = parseProgramForm(form)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    setErrors({})
    setServerError(null)
    inFlight.current = true
    setSaving(true)
    try {
      await onCreate(parsed.input)
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not create the program."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  function retry() {
    if (branches.isError) void branches.refetch()
    if (subjects.isError) void subjects.refetch()
    if (lecturers.isError) void lecturers.refetch()
  }

  const fieldError = (key: keyof ProgramFormState) =>
    errors[key] ? (
      <p className="text-xs text-destructive">{errors[key]}</p>
    ) : null

  return (
    <>
      <form
        id="course-program-form"
        className="flex flex-col gap-5"
        onSubmit={handleSubmit}
        noValidate
      >
        {loadFailed ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
          >
            <span>
              Could not load the branches, subjects and teachers for this form.
            </span>
            <Button type="button" variant="outline" size="sm" onClick={retry}>
              Retry
            </Button>
          </div>
        ) : loading ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading branches, subjects and teachers
          </p>
        ) : (
          <>
            {refreshFailed ? (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
              >
                <span>
                  Could not refresh the branches, subjects and teachers. What is
                  shown may be out of date; your entries are kept.
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={retry}
                >
                  Retry
                </Button>
              </div>
            ) : null}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="program-name">Program name</Label>
              <Input
                disabled={saving}
                id="program-name"
                value={form.name}
                onChange={(event) => set("name", event.target.value)}
                aria-invalid={errors.name ? true : undefined}
                placeholder="e.g. Photography Basics"
              />
              {fieldError("name")}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-branch">Branch</Label>
                <Select
                  disabled={saving}
                  items={branchOptions}
                  value={form.branchId || null}
                  onValueChange={(value) => chooseBranch(value ?? "")}
                >
                  <SelectTrigger
                    id="program-branch"
                    className="w-full"
                    aria-invalid={errors.branchId ? true : undefined}
                  >
                    <SelectValue placeholder="Choose a branch" />
                  </SelectTrigger>
                  <SelectContent>
                    {branchOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldError("branchId")}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-subject">Subject</Label>
                <Select
                  disabled={saving}
                  items={subjectOptions}
                  value={form.subjectId || null}
                  onValueChange={(value) => set("subjectId", value ?? "")}
                >
                  <SelectTrigger
                    id="program-subject"
                    className="w-full"
                    aria-invalid={errors.subjectId ? true : undefined}
                  >
                    <SelectValue placeholder="Choose a subject" />
                  </SelectTrigger>
                  <SelectContent>
                    {subjectOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {fieldError("subjectId")}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-learning">Learning mode</Label>
                <Select
                  disabled={saving}
                  items={learningOptions}
                  value={form.learningMode}
                  onValueChange={(value) =>
                    set("learningMode", (value ?? "scheduled") as LearningMode)
                  }
                >
                  <SelectTrigger id="program-learning" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {learningOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  {scheduled
                    ? "Runs in intakes and keeps an attendance register."
                    : "No intakes and no attendance register."}
                </p>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-delivery">Delivery mode</Label>
                <Select
                  disabled={saving}
                  items={deliveryOptions}
                  value={form.deliveryMode}
                  onValueChange={(value) =>
                    set("deliveryMode", (value ?? "physical") as DeliveryMode)
                  }
                >
                  <SelectTrigger id="program-delivery" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {deliveryOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-capacity">Capacity</Label>
                <Input
                  disabled={saving}
                  id="program-capacity"
                  inputMode="numeric"
                  value={form.capacity}
                  onChange={(event) => set("capacity", event.target.value)}
                  placeholder="No limit"
                  aria-invalid={errors.capacity ? true : undefined}
                />
                {errors.capacity ? (
                  fieldError("capacity")
                ) : scheduled ? (
                  <p className="text-xs text-muted-foreground">
                    With an intake, the intake&apos;s own capacity decides.
                  </p>
                ) : null}
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-status">Status</Label>
                <Select
                  disabled={saving}
                  items={statusOptions}
                  value={form.status}
                  onValueChange={(value) =>
                    set("status", value === "active" ? "active" : "draft")
                  }
                >
                  <SelectTrigger id="program-status" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statusOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  A draft takes no enrolments until you make it active.
                </p>
              </div>
            </div>

            {scheduled ? (
              <fieldset className="flex flex-col gap-4 rounded-lg border p-4">
                <legend className="px-1 text-sm font-medium">Intake</legend>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="program-intake-name">Intake name</Label>
                  <Input
                    disabled={saving}
                    id="program-intake-name"
                    value={form.intakeName}
                    onChange={(event) => set("intakeName", event.target.value)}
                    aria-invalid={errors.intakeName ? true : undefined}
                    placeholder="e.g. March 2027 intake"
                  />
                  {fieldError("intakeName")}
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="program-intake-starts">Starts</Label>
                    <Input
                      disabled={saving}
                      id="program-intake-starts"
                      type="date"
                      value={form.intakeStarts}
                      onChange={(event) => {
                        const next = event.target.value
                        set("intakeStarts", next)
                        // The end date is judged against the start, so editing the start clears an end-date range error the new dates no longer cause.
                        const end = form.intakeEnds.trim()
                        if (
                          errors.intakeEnds &&
                          (!end ||
                            (isCalendarDay(next.trim()) &&
                              isCalendarDay(end) &&
                              end >= next.trim()))
                        )
                          setErrors((prev) => ({
                            ...prev,
                            intakeEnds: undefined,
                          }))
                      }}
                      aria-invalid={errors.intakeStarts ? true : undefined}
                    />
                    {fieldError("intakeStarts")}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="program-intake-ends">Last day</Label>
                    <Input
                      disabled={saving}
                      id="program-intake-ends"
                      type="date"
                      value={form.intakeEnds}
                      onChange={(event) =>
                        set("intakeEnds", event.target.value)
                      }
                      aria-invalid={errors.intakeEnds ? true : undefined}
                    />
                    {errors.intakeEnds ? (
                      fieldError("intakeEnds")
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Blank for open-ended.
                      </p>
                    )}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="program-intake-capacity">Capacity</Label>
                    <Input
                      disabled={saving}
                      id="program-intake-capacity"
                      inputMode="numeric"
                      value={form.intakeCapacity}
                      onChange={(event) =>
                        set("intakeCapacity", event.target.value)
                      }
                      placeholder="No limit"
                      aria-invalid={errors.intakeCapacity ? true : undefined}
                    />
                    {fieldError("intakeCapacity")}
                  </div>
                </div>
              </fieldset>
            ) : null}

            <fieldset className="flex flex-col gap-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-medium">Default fee</legend>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="program-fee-name">Fee name</Label>
                <Input
                  disabled={saving}
                  id="program-fee-name"
                  value={form.feeName}
                  onChange={(event) => set("feeName", event.target.value)}
                  aria-invalid={errors.feeName ? true : undefined}
                  placeholder={`${subjectName} programme package`}
                />
                {fieldError("feeName")}
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="program-fee-amount">Package fee (LKR)</Label>
                  <Input
                    disabled={saving}
                    id="program-fee-amount"
                    inputMode="decimal"
                    value={form.feeAmount}
                    onChange={(event) => set("feeAmount", event.target.value)}
                    aria-invalid={errors.feeAmount ? true : undefined}
                    placeholder="e.g. 45000"
                  />
                  {fieldError("feeAmount")}
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="program-fee-months">Access (months)</Label>
                  <Input
                    disabled={saving}
                    id="program-fee-months"
                    inputMode="numeric"
                    value={form.feeMonths}
                    onChange={(event) => set("feeMonths", event.target.value)}
                    aria-invalid={errors.feeMonths ? true : undefined}
                    placeholder="Lifetime"
                  />
                  {errors.feeMonths ? (
                    fieldError("feeMonths")
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Counted from enrolment. Blank for lifetime access.
                    </p>
                  )}
                </div>
              </div>
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="program-teacher">Teacher (optional)</Label>
              <Select
                disabled={saving}
                items={teacherOptions}
                value={form.lecturerId || NO_TEACHER}
                onValueChange={(value) =>
                  set("lecturerId", !value || value === NO_TEACHER ? "" : value)
                }
              >
                <SelectTrigger id="program-teacher" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {teacherOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {form.branchId && teachersHere.length === 0
                  ? "No teacher teaches at this branch yet. Add the branch to a teacher under Lecturers first, or add a teacher later."
                  : "Only teachers at the chosen branch are listed. The teacher gets the full share."}
              </p>
            </div>
          </>
        )}

        {serverError ? (
          <p role="alert" className="text-sm text-destructive">
            {serverError}
          </p>
        ) : null}

        <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            The fee is a one-time package for all grades and takes effect today,
            so students can be enrolled as soon as the program is active. Weekly
            schedules, installment plans and more teachers are added later. The
            learning mode, branch and subject cannot change once the program is
            created.
          </span>
        </div>
      </form>

      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="course-program-form"
          disabled={saving || loading || loadFailed}
        >
          {saving ? "Creating" : "Create program"}
        </Button>
      </DialogFooter>
    </>
  )
}
