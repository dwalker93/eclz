"use client"

import { useRef, useState } from "react"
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
import { Switch } from "@workspace/ui/components/switch"
import {
  CalendarRangeIcon,
  CircleAlertIcon,
  InfoIcon,
  LockIcon,
} from "lucide-react"

import {
  parseTermForm,
  termFormFrom,
  type TermFormErrors,
  type TermFormState,
} from "@/hooks/terms/term-form"
import type { TermEdit, TermInput, TermRow } from "@/hooks/terms/types"

type TermFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The term being edited, or none for a new one. */
  term?: TermRow | null
  /** The term that is current now, to warn when saving would replace it. */
  currentTerm?: TermRow | null
  /**
   * Saves a new term (everything) or an edit (only what changed; never called when nothing changed). Rejects with an Error whose message is shown in
   * the dialog. On success the caller closes the dialog.
   */
  onSave: (input: TermInput | TermEdit) => Promise<void>
}

export function TermFormDialog({
  open,
  onOpenChange,
  term,
  currentTerm,
  onSave,
}: TermFormDialogProps) {
  const [saving, setSaving] = useState(false)
  const isEdit = Boolean(term)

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
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarRangeIcon className="size-4" aria-hidden="true" />
            {isEdit ? "Edit academic term" : "Add academic term"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Change the term name, dates or current marker."
              : "Create an academic term for classes."}
          </DialogDescription>
        </DialogHeader>
        {/* Mounted only while open, so every opening starts from the term's current values. */}
        {open ? (
          <TermForm
            key={term?.id ?? "new"}
            term={term ?? null}
            currentTerm={currentTerm ?? null}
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

function TermForm({
  term,
  currentTerm,
  saving,
  setSaving,
  onCancel,
  onClose,
  onSave,
}: {
  term: TermRow | null
  currentTerm: TermRow | null
  saving: boolean
  setSaving: (saving: boolean) => void
  onCancel: () => void
  onClose: () => void
  onSave: (input: TermInput | TermEdit) => Promise<void>
}) {
  const [form, setForm] = useState<TermFormState>(() => termFormFrom(term))
  const [errors, setErrors] = useState<TermFormErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  // The state flips too late to stop a fast second click on a new term (names are not unique); this does not.
  const inFlight = useRef(false)
  const isEdit = term !== null
  const datesLocked = term?.datesLocked === true

  function set<K extends keyof TermFormState>(key: K, value: TermFormState[K]) {
    setForm((previous) => ({ ...previous, [key]: value }))
    setErrors((previous) => (previous[key] ? { ...previous, [key]: undefined } : previous))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return
    const parsed = parseTermForm(form, term)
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
      await onSave(parsed.input as TermInput | TermEdit)
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not save the term."
      )
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  const replacingCurrent =
    form.isCurrent && currentTerm !== null && currentTerm.id !== term?.id

  const fieldError = (key: keyof TermFormState, id: string) =>
    errors[key] ? (
      <p id={id} className="text-xs text-destructive">
        {errors[key]}
      </p>
    ) : null

  return (
    <>
      <form
        id="term-form"
        className="flex flex-col gap-4"
        onSubmit={handleSubmit}
        noValidate
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="term-name">
            <span>
              Term name
              <span className="ml-0.5 text-destructive" aria-hidden="true">
                *
              </span>
            </span>
          </Label>
          <Input
            id="term-name"
            value={form.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="e.g. 2027 Term 1"
            disabled={saving}
            aria-invalid={errors.name ? true : undefined}
            aria-describedby={errors.name ? "term-name-error" : undefined}
          />
          {fieldError("name", "term-name-error")}
        </div>

        {datesLocked ? (
          <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2.5 text-sm text-muted-foreground">
            <LockIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              The dates are locked: a per-term fee has already been billed for
              a course in this term, and moving them would bill the term
              again. The name and current marker can still change.
            </span>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="term-starts-on">
              <span>
                Starts on
                <span className="ml-0.5 text-destructive" aria-hidden="true">
                  *
                </span>
              </span>
            </Label>
            <Input
              id="term-starts-on"
              type="date"
              value={form.startsOn}
              onChange={(event) => set("startsOn", event.target.value)}
              disabled={saving || datesLocked}
              aria-invalid={errors.startsOn ? true : undefined}
              aria-describedby={errors.startsOn ? "term-starts-error" : undefined}
            />
            {fieldError("startsOn", "term-starts-error")}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="term-ends-on">
              <span>
                Ends on
                <span className="ml-0.5 text-destructive" aria-hidden="true">
                  *
                </span>
              </span>
            </Label>
            <Input
              id="term-ends-on"
              type="date"
              value={form.endsOn}
              onChange={(event) => set("endsOn", event.target.value)}
              disabled={saving || datesLocked}
              aria-invalid={errors.endsOn ? true : undefined}
              aria-describedby={errors.endsOn ? "term-ends-error" : undefined}
            />
            {errors.endsOn ? (
              fieldError("endsOn", "term-ends-error")
            ) : (
              <p className="text-xs text-muted-foreground">
                Inclusive last day of the term.
              </p>
            )}
          </div>
        </div>

        <Label
          htmlFor="term-current-toggle"
          className="flex items-start justify-between gap-4 rounded-lg border p-3 font-normal"
        >
          <span className="flex flex-col gap-0.5">
            <span className="text-sm font-medium">Mark as current term</span>
            <span className="text-xs text-muted-foreground">
              Only one academic term can be current. Turning this on replaces
              the existing current marker.
            </span>
          </span>
          <Switch
            id="term-current-toggle"
            checked={form.isCurrent}
            disabled={saving}
            onCheckedChange={(checked) => set("isCurrent", checked)}
          />
        </Label>

        {replacingCurrent && currentTerm ? (
          <div className="flex items-start gap-2 rounded-md border border-amber-600/20 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-300">
            <CircleAlertIcon
              className="mt-0.5 size-4 shrink-0"
              aria-hidden="true"
            />
            <span>
              “{currentTerm.name}” is the current term now and will no longer be
              current.
            </span>
          </div>
        ) : null}

        <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            Terms belong to classes and are shared by every branch. Programs use
            intakes instead, so this form never changes a program.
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
        <Button type="submit" form="term-form" disabled={saving}>
          {saving ? "Saving…" : isEdit ? "Save changes" : "Add term"}
        </Button>
      </DialogFooter>
    </>
  )
}
