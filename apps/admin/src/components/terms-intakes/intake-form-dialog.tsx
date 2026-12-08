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
import { CalendarRangeIcon, InfoIcon } from "lucide-react"

import {
  intakeFormFrom,
  parseIntakeForm,
  type IntakeFormErrors,
  type IntakeFormState,
} from "@/hooks/intakes/intake-form"
import type { IntakeEdit, IntakeInput, IntakeRow } from "@/hooks/intakes/types"
import { intakeStatusLabels, type IntakeStatus } from "@/lib/courses-data"

export type ProgramOption = { value: string; label: string }

const statusOptions = (Object.keys(intakeStatusLabels) as IntakeStatus[]).map(
  (value) => ({ value, label: intakeStatusLabels[value] })
)

type IntakeFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The intake being edited, or none for a new one. */
  intake?: IntakeRow | null
  /** Scheduled programs that are draft or active: the ones that take a new intake. */
  programs: ProgramOption[]
  /** The program list is still loading, or could not be loaded (with a way to try again). An empty list means something only after it loaded. */
  programsPending?: boolean
  programsError?: boolean
  onRetryPrograms?: () => void
  /**
   * Saves a new intake (everything) or an edit (only what changed; never called when nothing changed). Rejects with an Error whose message is shown
   * in the dialog. On success the caller closes the dialog.
   */
  onSave: (input: IntakeInput | IntakeEdit) => Promise<void>
}

export function IntakeFormDialog({
  open,
  onOpenChange,
  intake,
  programs,
  programsPending = false,
  programsError = false,
  onRetryPrograms,
  onSave,
}: IntakeFormDialogProps) {
  const [saving, setSaving] = useState(false)
  const isEdit = Boolean(intake)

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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarRangeIcon className="size-4" aria-hidden="true" />
            {isEdit ? "Edit program intake" : "Add program intake"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Change this intake's name, dates, capacity or status."
              : "Create an intake for a scheduled program."}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the intake's current values. */}
        {open ? (
          <IntakeForm
            key={intake?.id ?? "new"}
            intake={intake ?? null}
            programs={programs}
            programsPending={programsPending}
            programsError={programsError}
            onRetryPrograms={onRetryPrograms}
            saving={saving}
            setSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onClose={() => onOpenChange(false)}
            onSave={onSave}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function IntakeForm({
  intake,
  programs,
  programsPending,
  programsError,
  onRetryPrograms,
  saving,
  setSaving,
  onCancel,
  onClose,
  onSave,
}: {
  intake: IntakeRow | null
  programs: ProgramOption[]
  programsPending: boolean
  programsError: boolean
  onRetryPrograms?: () => void
  saving: boolean
  setSaving: (saving: boolean) => void
  onCancel: () => void
  onClose: () => void
  onSave: (input: IntakeInput | IntakeEdit) => Promise<void>
}) {
  const isEditForm = intake !== null
  const [form, setForm] = useState<IntakeFormState>(() =>
    intakeFormFrom(intake, programs[0]?.value ?? "")
  )
  // Programs can arrive after the form opened: choose the first one then, unless the person already chose.
  const firstProgram = programs[0]?.value ?? ""
  useEffect(() => {
    if (!isEditForm && firstProgram) {
      setForm((prev) =>
        prev.courseId ? prev : { ...prev, courseId: firstProgram }
      )
    }
  }, [firstProgram, isEditForm])
  const [errors, setErrors] = useState<IntakeFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  // The state flips too late to stop a fast second click on a new intake (names are not unique); this does not.
  const inFlight = useRef(false)
  const isEdit = intake !== null

  function set<K extends keyof IntakeFormState>(
    key: K,
    value: IntakeFormState[K]
  ) {
    setForm((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) =>
      previous[key] ? { ...previous, [key]: undefined } : previous
    )
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const parsed = parseIntakeForm(form, intake)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    if (isEdit && Object.keys(parsed.input).length === 0) {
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
        error instanceof Error ? error.message : "Could not save the intake."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  const fieldError = (key: keyof IntakeFormState, id: string) =>
    errors[key] ? (
      <p id={id} className="text-xs text-destructive">
        {errors[key]}
      </p>
    ) : null

  return (
    <>
      <form
        id="intake-form"
        className="flex flex-col gap-4"
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="intake-program">
            <span>
              Program
              {isEdit ? null : (
                <span className="ml-0.5 text-destructive" aria-hidden="true">
                  *
                </span>
              )}
            </span>
          </Label>
          {isEdit && intake ? (
            <>
              <Input
                id="intake-program"
                value={`${intake.program.name} · ${intake.program.branch.name}`}
                readOnly
                disabled
              />
              <p className="text-xs text-muted-foreground">
                An intake stays with its program.
              </p>
            </>
          ) : programs.length === 0 ? (
            <p
              id="intake-program"
              className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground"
            >
              {programsPending ? (
                "Loading programs…"
              ) : programsError ? (
                <>
                  Could not load the programs.{" "}
                  {onRetryPrograms ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onRetryPrograms}
                    >
                      Retry
                    </Button>
                  ) : null}
                </>
              ) : (
                "No program can take an intake yet. Create a scheduled program first (a closed or archived program takes none)."
              )}
            </p>
          ) : (
            <>
              <Select
                items={programs}
                value={form.courseId}
                disabled={saving}
                onValueChange={(value) => set("courseId", value ?? "")}
              >
                <SelectTrigger
                  id="intake-program"
                  className="w-full"
                  aria-invalid={errors.courseId ? true : undefined}
                >
                  <SelectValue placeholder="Choose a program" />
                </SelectTrigger>
                <SelectContent>
                  {programs.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {errors.courseId ? (
                fieldError("courseId", "intake-program-error")
              ) : (
                <p className="text-xs text-muted-foreground">
                  Only scheduled programs that are draft or active take an
                  intake.
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="intake-name">
            <span>
              Intake name
              <span className="ml-0.5 text-destructive" aria-hidden="true">
                *
              </span>
            </span>
          </Label>
          <Input
            id="intake-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="e.g. June 2027 intake"
            disabled={saving}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "intake-name-error" : undefined}
          />
          {fieldError("name", "intake-name-error")}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="intake-starts-on">
              <span>
                Starts on
                <span className="ml-0.5 text-destructive" aria-hidden="true">
                  *
                </span>
              </span>
            </Label>
            <Input
              id="intake-starts-on"
              type="date"
              value={form.startsOn}
              onChange={(event) => set("startsOn", event.target.value)}
              disabled={saving}
              aria-invalid={errors.startsOn ? true : undefined}
              aria-describedby={
                errors.startsOn ? "intake-starts-error" : undefined
              }
            />
            {fieldError("startsOn", "intake-starts-error")}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="intake-ends-on">
              <span>
                Ends on
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  (optional)
                </span>
              </span>
            </Label>
            <Input
              id="intake-ends-on"
              type="date"
              value={form.endsOn}
              onChange={(event) => set("endsOn", event.target.value)}
              disabled={saving}
              aria-invalid={errors.endsOn ? true : undefined}
              aria-describedby={errors.endsOn ? "intake-ends-error" : undefined}
            />
            {errors.endsOn ? (
              fieldError("endsOn", "intake-ends-error")
            ) : (
              <p className="text-xs text-muted-foreground">
                Inclusive last day. Leave blank for open-ended.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="intake-capacity">
              <span>
                Capacity
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  (optional)
                </span>
              </span>
            </Label>
            <Input
              id="intake-capacity"
              type="number"
              min={1}
              value={form.capacity}
              onChange={(event) => set("capacity", event.target.value)}
              placeholder="e.g. 40"
              disabled={saving}
              aria-invalid={errors.capacity ? true : undefined}
              aria-describedby={
                errors.capacity ? "intake-capacity-error" : undefined
              }
            />
            {errors.capacity ? (
              fieldError("capacity", "intake-capacity-error")
            ) : (
              <p className="text-xs text-muted-foreground">
                {isEdit && intake
                  ? `Blank for no limit. At least ${intake.enrolledCount} (the active enrolments).`
                  : "Leave blank for no capacity limit."}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="intake-status">Status</Label>
            <Select
              items={statusOptions}
              value={form.status}
              disabled={saving}
              onValueChange={(value) =>
                set("status", (value ?? "open") as IntakeStatus)
              }
            >
              <SelectTrigger id="intake-status" className="w-full">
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
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Only an open intake accepts new enrolments. Running and closed ones
            do not, and the status can move between all three at any time.
          </span>
        </div>

        {serverError ? (
          <p role="alert" className="text-sm text-destructive">
            {serverError}
          </p>
        ) : null}
      </form>

      <DialogFooter className="gap-2">
        <Button variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button
          type="submit"
          form="intake-form"
          disabled={saving || (!isEdit && programs.length === 0)}
        >
          {saving ? "Saving…" : isEdit ? "Save changes" : "Add intake"}
        </Button>
      </DialogFooter>
    </>
  )
}
