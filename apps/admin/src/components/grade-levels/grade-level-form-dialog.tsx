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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { InfoIcon, LayersIcon } from "lucide-react"

import type { GradeLevelInput, GradeLevelRow } from "@/hooks/grade-levels/types"
import { gradeStageOptions } from "@/lib/grade-stages"
import type { GradeStage } from "@/lib/students-data"

type GradeLevelFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** When set, the dialog edits this grade level; otherwise it creates a new one. */
  gradeLevel?: GradeLevelRow | null
  /** Lower-case names of the other grades, for a quick check; the server has the final say. */
  existingNames: string[]
  /** Saves; rejects with an Error whose message is shown in the dialog. */
  onSave: (input: GradeLevelInput, gradeLevelId: string | null) => Promise<void>
}

export function GradeLevelFormDialog({
  open,
  onOpenChange,
  gradeLevel,
  existingNames,
  onSave,
}: GradeLevelFormDialogProps) {
  const [name, setName] = useState("")
  const [stage, setStage] = useState<GradeStage>("primary")
  const [nameError, setNameError] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const isEdit = Boolean(gradeLevel)

  useEffect(() => {
    if (!open) return
    setName(gradeLevel?.name ?? "")
    setStage(gradeLevel?.stage ?? "primary")
    setNameError(null)
    setServerError(null)
  }, [open, gradeLevel?.id])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    // An old save failure is gone before the draft is checked again, even if the check stops the submit.
    setServerError(null)
    const trimmed = name.trim().replace(/\s+/g, " ")
    const own = (gradeLevel?.name ?? "").toLowerCase()
    if (!trimmed) {
      setNameError("Grade level name is required.")
      return
    }
    if (
      trimmed.toLowerCase() !== own &&
      existingNames.includes(trimmed.toLowerCase())
    ) {
      setNameError(`“${trimmed}” already exists. Grade level names are unique.`)
      return
    }
    setNameError(null)
    setSaving(true)
    try {
      await onSave({ name: trimmed, stage }, gradeLevel?.id ?? null)
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not save the grade level."
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // A save in flight cannot be dismissed (Escape, overlay, Close).
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LayersIcon className="size-4" aria-hidden="true" />
            {isEdit ? "Edit grade level" : "Add grade level"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Rename the grade or change its stage. Its place in the order stays."
              : "The new grade goes after the last one in the order."}
          </DialogDescription>
        </DialogHeader>

        <form
          id="grade-level-form"
          className="flex flex-col gap-4"
          onSubmit={handleSubmit}
          noValidate
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="grade-level-name">
              Grade level name
              <span className="ml-0.5 text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Input
              id="grade-level-name"
              required
              value={name}
              onChange={(event) => {
                setServerError(null)
                setName(event.target.value)
              }}
              placeholder="e.g. Grade 14"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? "grade-level-name-error" : undefined}
            />
            {nameError ? (
              <p id="grade-level-name-error" className="text-xs text-destructive">
                {nameError}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                The display name shown in promotion and class setup.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="grade-level-stage">
              Stage
              <span className="ml-0.5 text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Select
              items={gradeStageOptions}
              value={stage}
              onValueChange={(value) => {
                setServerError(null)
                setStage((value ?? "primary") as GradeStage)
              }}
            >
              <SelectTrigger id="grade-level-stage" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {gradeStageOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {serverError ? (
            <p role="alert" className="text-sm text-destructive">
              {serverError}
            </p>
          ) : null}

          <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              The order is not edited here: promotion moves a student to the
              next grade in the order, so grades are added at the end and keep
              their place. A grade is never deleted, because students’ history,
              courses and fees refer to it.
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
          <Button type="submit" form="grade-level-form" disabled={saving}>
            {saving ? "Saving" : isEdit ? "Save changes" : "Add grade level"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
