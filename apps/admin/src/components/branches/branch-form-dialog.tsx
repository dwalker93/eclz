"use client"

import { useEffect, useRef, useState } from "react"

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
import { InfoIcon, MapPinIcon } from "lucide-react"

import type { BranchRow } from "@/hooks/branches/types"

export type BranchDraft = {
  name: string
  address: string | null
  phone: string | null
  isDefault: boolean
}

type FormState = {
  name: string
  address: string
  phone: string
  isDefault: boolean
}

type FormErrors = {
  name?: string
  phone?: string
}

type BranchFormDialogProps = {
  open: boolean
  branch: BranchRow | null
  isCreating: boolean
  /** Branch names (lower-case) that already exist, for a quick uniqueness check; the server has the final say. */
  existingNames: string[]
  onOpenChange: (open: boolean) => void
  /** Saves; rejects with an Error whose message is shown in the dialog. */
  onSave: (draft: BranchDraft, branchId: string | null) => Promise<void>
}

function createEmptyForm(branch: BranchRow | null): FormState {
  return {
    name: branch?.name ?? "",
    address: branch?.address ?? "",
    phone: branch?.phone ?? "",
    isDefault: branch?.isDefault ?? false,
  }
}

export function BranchFormDialog({
  open,
  branch,
  isCreating,
  existingNames,
  onOpenChange,
  onSave,
}: BranchFormDialogProps) {
  const nameRef = useRef<HTMLInputElement>(null)
  const [form, setForm] = useState<FormState>(() => createEmptyForm(branch))
  const [errors, setErrors] = useState<FormErrors>({})
  const [saving, setSaving] = useState(false)
  const [serverError, setServerError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setForm(createEmptyForm(branch))
    setErrors({})
    setServerError(null)
  }, [open, branch?.id])

  function update<K extends keyof FormState>(key: K, value: FormState[K]) {
    // An old save failure no longer describes the form once it changes.
    setServerError(null)
    setForm((previous) => ({ ...previous, [key]: value }))
  }

  async function handleSubmit() {
    const nextErrors: FormErrors = {}
    const name = form.name.trim()
    const otherNames = existingNames.filter(
      (existing) => existing !== (branch?.name ?? "").toLowerCase()
    )

    if (!name) {
      nextErrors.name = "Enter a branch name."
    } else if (otherNames.includes(name.toLowerCase())) {
      nextErrors.name = "A branch with this name already exists."
    }

    if (form.phone.trim() && form.phone.replace(/\D/g, "").length < 9) {
      nextErrors.phone = "Enter a valid phone number, or leave it blank."
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors)
      return
    }

    setErrors({})
    setServerError(null)
    setSaving(true)
    try {
      await onSave(
        {
          name,
          address: form.address.trim() || null,
          phone: form.phone.trim() || null,
          isDefault: form.isDefault,
        },
        branch?.id ?? null
      )
    } catch (error) {
      setServerError(error instanceof Error ? error.message : "Could not save the branch.")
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
      <DialogContent
        initialFocus={nameRef}
        showCloseButton={!saving}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <MapPinIcon className="size-4" aria-hidden="true" />
            {isCreating ? "Add branch" : "Edit branch"}
          </DialogTitle>
          <DialogDescription>
            Branches scope courses, students, invoices, payments, receipts and
            bank accounts.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="branch-name">
              Branch name
              <span className="ml-0.5 text-destructive" aria-hidden="true">
                *
              </span>
            </Label>
            <Input
              id="branch-name"
              ref={nameRef}
              value={form.name}
              onChange={(event) => update("name", event.target.value)}
              placeholder="e.g. Matara"
              aria-invalid={errors.name ? true : undefined}
            />
            {errors.name ? (
              <p className="text-xs text-destructive">{errors.name}</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Name is unique within the organization.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="branch-address">Address</Label>
            <Input
              id="branch-address"
              value={form.address}
              onChange={(event) => update("address", event.target.value)}
              placeholder="Street, city"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="branch-phone">Phone</Label>
            <Input
              id="branch-phone"
              value={form.phone}
              onChange={(event) => update("phone", event.target.value)}
              placeholder="+94 11 234 5600"
              inputMode="tel"
              aria-invalid={errors.phone ? true : undefined}
            />
            {errors.phone ? (
              <p className="text-xs text-destructive">{errors.phone}</p>
            ) : null}
          </div>

          {isCreating ? (
            <label className="flex items-center justify-between gap-3 rounded-lg border p-3">
              <span className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">Default branch</span>
                <span className="text-xs text-muted-foreground">
                  Only one branch is the default. Turning this on replaces the
                  current one.
                </span>
              </span>
              <Switch
                checked={form.isDefault}
                onCheckedChange={(checked) => update("isDefault", checked)}
                aria-label="Mark as the default branch"
              />
            </label>
          ) : null}

          <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              A branch is never deleted, because students, courses and bank
              accounts refer to it. To change the default of an existing
              branch, use “Set as default” in the directory.
            </span>
          </div>

          {serverError ? (
            <p role="alert" className="text-sm text-destructive">
              {serverError}
            </p>
          ) : null}
        </div>

        <DialogFooter className="gap-2">
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={saving}>
            {saving ? "Saving" : isCreating ? "Add branch" : "Save changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
