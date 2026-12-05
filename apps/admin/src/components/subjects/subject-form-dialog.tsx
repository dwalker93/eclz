"use client"

import { useEffect, useState } from "react"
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
import { InfoIcon, LibraryBigIcon } from "lucide-react"

import type { SubjectInput, SubjectRow } from "@/hooks/subjects/types"

type SubjectFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** When set, the dialog edits this subject; otherwise it creates a new one. */
  subject?: SubjectRow | null
  /** The other subjects, for a quick check; the server has the final say. */
  others: { id: string; name: string; code: string | null }[]
  /** Saves; rejects with an Error whose message is shown in the dialog. */
  onSave: (input: SubjectInput, subjectId: string | null) => Promise<void>
}

export function SubjectFormDialog({
  open,
  onOpenChange,
  subject,
  others,
  onSave,
}: SubjectFormDialogProps) {
  const [name, setName] = useState("")
  const [code, setCode] = useState("")
  const [errors, setErrors] = useState<{ name?: string; code?: string }>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const isEdit = Boolean(subject)

  useEffect(() => {
    if (!open) return
    setName(subject?.name ?? "")
    setCode(subject?.code ?? "")
    setErrors({})
    setServerError(null)
  }, [open, subject?.id])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // An old save failure is gone before the draft is checked again, even if the check stops the submit.
    setServerError(null)
    const n = name.trim().replace(/\s+/g, " ")
    const c = code.trim()
    const next: { name?: string; code?: string } = {}
    const rest = others.filter((o) => o.id !== subject?.id)
    if (!n) next.name = "Subject name is required."
    else if (rest.some((o) => o.name.toLowerCase() === n.toLowerCase()))
      next.name = `“${n}” already exists. Subject names are unique.`
    if (c && !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(c))
      next.code = "Use letters, digits, - and _ only."
    else if (c && rest.some((o) => o.code?.toLowerCase() === c.toLowerCase()))
      next.code = `Code “${c.toUpperCase()}” is already used. Codes are unique when set.`
    setErrors(next)
    if (Object.keys(next).length > 0) return
    setSaving(true)
    try {
      await onSave({ name: n, code: c || null }, subject?.id ?? null)
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not save the subject."
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A save in flight cannot be dismissed (Escape, overlay, Close), so it cannot land in a dialog opened for another subject.
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LibraryBigIcon className="size-4" aria-hidden="true" />
            {isEdit ? "Edit subject" : "Add subject"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Change the subject name or code."
              : "Add a subject to the catalog used by courses and class setup."}
          </DialogDescription>
        </DialogHeader>

        <form
          id="subject-form"
          className="flex flex-col gap-4"
          onSubmit={handleSubmit}
          noValidate
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="subject-name">
              Subject name
              <span className="ml-0.5 text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Input
              id="subject-name"
              required
              value={name}
              onChange={(event) => {
                setServerError(null)
                setName(event.target.value)
              }}
              placeholder="e.g. Combined Mathematics"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? "subject-name-error" : undefined}
            />
            {errors.name ? (
              <p id="subject-name-error" className="text-xs text-destructive">
                {errors.name}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="subject-code">Code (optional)</Label>
            <Input
              id="subject-code"
              value={code}
              onChange={(event) => {
                setServerError(null)
                setCode(event.target.value)
              }}
              placeholder="e.g. MATH"
              maxLength={20}
              aria-invalid={errors.code ? true : undefined}
              aria-describedby={errors.code ? "subject-code-error" : undefined}
            />
            {errors.code ? (
              <p id="subject-code-error" className="text-xs text-destructive">
                {errors.code}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Saved in capitals. Leave blank for none.
              </p>
            )}
          </div>

          {serverError ? (
            <p role="alert" className="text-sm text-destructive">
              {serverError}
            </p>
          ) : null}

          <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              A subject stores only a code and a name. A subject is never
              deleted, because courses and commission rules refer to it.
            </span>
          </div>
        </form>

        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button type="submit" form="subject-form" disabled={saving}>
            {saving ? "Saving" : isEdit ? "Save changes" : "Add subject"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
