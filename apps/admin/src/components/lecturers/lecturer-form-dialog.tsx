"use client"

import { useEffect, useState } from "react"
import type { FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Checkbox } from "@workspace/ui/components/checkbox"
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
import { InfoIcon, PresentationIcon } from "lucide-react"

import type { LecturerInput, LecturerRow } from "@/hooks/lecturers/types"

type LecturerFormDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** When set, the dialog edits this lecturer; otherwise it creates a new one. */
  lecturer?: LecturerRow | null
  /** Branches to choose from. */
  branches: { id: string; name: string }[]
  branchesLoading: boolean
  /** Saves; rejects with an Error whose message is shown in the dialog. */
  onSave: (input: LecturerInput, lecturerId: string | null) => Promise<void>
}

export function LecturerFormDialog({
  open,
  onOpenChange,
  lecturer,
  branches,
  branchesLoading,
  onSave,
}: LecturerFormDialogProps) {
  const [fullName, setFullName] = useState("")
  const [qualification, setQualification] = useState("")
  const [bio, setBio] = useState("")
  const [branchIds, setBranchIds] = useState<string[]>([])
  const [errors, setErrors] = useState<{ fullName?: string; branchIds?: string }>(
    {}
  )
  const [serverError, setServerError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const isEdit = Boolean(lecturer)

  useEffect(() => {
    if (!open) return
    setFullName(lecturer?.fullName ?? "")
    setQualification(lecturer?.qualification ?? "")
    setBio(lecturer?.bio ?? "")
    setBranchIds(lecturer?.branches.map((b) => b.id) ?? [])
    setErrors({})
    setServerError(null)
  }, [open, lecturer?.id])

  function toggleBranch(id: string, checked: boolean | "indeterminate") {
    setBranchIds((current) =>
      checked === true
        ? [...new Set([...current, id])]
        : current.filter((value) => value !== id)
    )
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const name = fullName.trim().replace(/\s+/g, " ")
    const next: { fullName?: string; branchIds?: string } = {}
    if (!name) next.fullName = "Full name is required."
    if (branchIds.length === 0)
      next.branchIds = "Choose at least one branch the lecturer teaches at."
    setErrors(next)
    if (Object.keys(next).length > 0) return
    setServerError(null)
    setSaving(true)
    try {
      await onSave(
        {
          fullName: name,
          qualification: qualification.trim() || null,
          bio: bio.trim() || null,
          branchIds,
        },
        lecturer?.id ?? null
      )
    } catch (error) {
      setServerError(
        error instanceof Error ? error.message : "Could not save the lecturer."
      )
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PresentationIcon className="size-4" aria-hidden="true" />
            {isEdit ? "Edit lecturer" : "Add lecturer"}
          </DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Change the profile or the branches this lecturer teaches at."
              : "Add a lecturer profile. Portal access and the login are set up separately."}
          </DialogDescription>
        </DialogHeader>

        <form
          id="lecturer-form"
          className="flex flex-col gap-4"
          onSubmit={handleSubmit}
          noValidate
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lecturer-name">
              Full name
              <span className="ml-0.5 text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Input
              id="lecturer-name"
              value={fullName}
              onChange={(event) => setFullName(event.target.value)}
              aria-invalid={errors.fullName ? true : undefined}
              aria-describedby={errors.fullName ? "lecturer-name-error" : undefined}
            />
            {errors.fullName ? (
              <p id="lecturer-name-error" className="text-xs text-destructive">
                {errors.fullName}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lecturer-qualification">Qualification</Label>
            <Input
              id="lecturer-qualification"
              value={qualification}
              onChange={(event) => setQualification(event.target.value)}
              maxLength={200}
              placeholder="e.g. M.Sc. in Mathematics"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="lecturer-bio">Biography</Label>
            <Textarea
              id="lecturer-bio"
              value={bio}
              onChange={(event) => setBio(event.target.value)}
              rows={4}
              maxLength={2000}
              placeholder="Short teaching background and subjects."
            />
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium">Branches</p>
              <Badge variant="outline" className="rounded-full">
                {branchIds.length} selected
              </Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              The branches the lecturer teaches at. A branch cannot be removed
              while the lecturer has a course there that is not archived.
            </p>
            {branchesLoading ? (
              <p className="text-sm text-muted-foreground">Loading branches</p>
            ) : (
              <div
                className="grid grid-cols-1 gap-2 sm:grid-cols-2"
                aria-describedby={
                  errors.branchIds ? "lecturer-branches-error" : undefined
                }
              >
                {branches.map((branch) => (
                  <Label
                    key={branch.id}
                    className="flex w-full items-center gap-2 rounded-lg border px-3 py-2 font-normal"
                  >
                    <Checkbox
                      checked={branchIds.includes(branch.id)}
                      onCheckedChange={(value) => toggleBranch(branch.id, value)}
                    />
                    {branch.name}
                  </Label>
                ))}
              </div>
            )}
            {errors.branchIds ? (
              <p
                id="lecturer-branches-error"
                className="text-xs text-destructive"
                role="alert"
              >
                {errors.branchIds}
              </p>
            ) : null}
          </div>

          {serverError ? (
            <p role="alert" className="text-sm text-destructive">
              {serverError}
            </p>
          ) : null}

          <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              A lecturer is never deleted, because commissions and payouts refer
              to the profile. Course assignments are made on the Courses page.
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
          <Button type="submit" form="lecturer-form" disabled={saving}>
            {saving ? "Saving" : isEdit ? "Save changes" : "Add lecturer"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
