"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { editStateOf, parseGuardianEdit } from "@/hooks/guardians/guardians-form"
import type { GuardianEditErrors, GuardianEditState } from "@/hooks/guardians/guardians-form"
import type { GuardianDetail } from "@/hooks/guardians/types"
import { useUpdateGuardian } from "@/hooks/guardians/use-guardian-mutations"
import { ApiError } from "@/lib/api-client"

/** The guardian's own details. The phone number has its own step because it is also the parent's login. */
export function GuardianEditDialog({ guardian, open, onOpenChange, onDone }: { guardian: GuardianDetail["guardian"] | null; open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }) {
  return (
    <Dialog open={open && guardian !== null} onOpenChange={onOpenChange}>
      {guardian ? <EditForm key={guardian.id} guardian={guardian} onClose={() => onOpenChange(false)} onDone={onDone} /> : null}
    </Dialog>
  )
}

function EditForm({ guardian, onClose, onDone }: { guardian: GuardianDetail["guardian"]; onClose: () => void; onDone: (message: string) => void }) {
  const update = useUpdateGuardian()
  const [state, setState] = useState<GuardianEditState>(() => editStateOf(guardian))
  const [errors, setErrors] = useState<GuardianEditErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const parsed = parseGuardianEdit(state, guardian)
  const unchanged = parsed.ok && Object.keys(parsed.change).length === 0
  const saving = update.isPending
  const set = (key: keyof GuardianEditState) => (value: string) => {
    setState((s) => ({ ...s, [key]: value }))
    setErrors((e) => ({ ...e, [key]: undefined }))
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    setServerError(null)
    if (!parsed.ok) {
      setErrors(parsed.errors)
      return
    }
    if (unchanged) return
    update.mutate(
      { id: guardian.id, change: parsed.change },
      {
        onSuccess: () => {
          onClose()
          onDone(`${guardian.fullName} was updated.`)
        },
        onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not save the guardian."),
      }
    )
  }

  return (
    <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>Edit guardian</DialogTitle>
          <DialogDescription>Only what you change is saved. To change the phone number, use Change phone: it moves the parent&apos;s login too.</DialogDescription>
        </DialogHeader>
        <Field id="gd-name" label="Full name" required error={errors.fullName}>
          <Input id="gd-name" value={state.fullName} onChange={(e) => set("fullName")(e.target.value)} maxLength={200} aria-invalid={errors.fullName ? true : undefined} autoComplete="off" />
        </Field>
        <Field id="gd-address" label="Address" optional error={errors.address}>
          <Textarea id="gd-address" value={state.address} onChange={(e) => set("address")(e.target.value)} maxLength={300} rows={2} aria-invalid={errors.address ? true : undefined} />
        </Field>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="gd-nic" label="NIC" optional error={errors.nic}>
            <Input id="gd-nic" value={state.nic} onChange={(e) => set("nic")(e.target.value)} maxLength={20} aria-invalid={errors.nic ? true : undefined} autoComplete="off" />
          </Field>
          <Field id="gd-email" label="Email" optional error={errors.email}>
            <Input id="gd-email" type="email" value={state.email} onChange={(e) => set("email")(e.target.value)} maxLength={254} aria-invalid={errors.email ? true : undefined} autoComplete="off" />
          </Field>
        </div>
        <ServerError message={serverError} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || unchanged}>
            {saving ? "Saving…" : "Save changes"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
