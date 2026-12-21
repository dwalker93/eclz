"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Textarea } from "@workspace/ui/components/textarea"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { parseSetup } from "@/hooks/promotions/promotions-form"
import { useCreatePromotionRun } from "@/hooks/promotions/use-promotion-mutations"
import { ApiError } from "@/lib/api-client"

/** A new run: the effective date (empty means the first day of next month) and a note. Nothing changes for any student until the run is confirmed. */
export function PromotionSetupDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; onCreated: (runId: string, message: string) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <SetupForm onClose={() => onOpenChange(false)} onCreated={onCreated} /> : null}
    </Dialog>
  )
}

function SetupForm({ onClose, onCreated }: { onClose: () => void; onCreated: (runId: string, message: string) => void }) {
  const create = useCreatePromotionRun()
  const [date, setDate] = useState("")
  const [note, setNote] = useState("")
  const [errors, setErrors] = useState<{ effectiveDate?: string; note?: string }>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = create.isPending

  function submit(event: FormEvent) {
    event.preventDefault()
    setServerError(null)
    const parsed = parseSetup({ effectiveDate: date, note }, { dateRequired: false })
    if (!parsed.ok) return setErrors(parsed.errors)
    create.mutate(parsed.value, {
      onSuccess: (r) => {
        onClose()
        onCreated(r.runId, `Draft created: ${r.items} ${r.items === 1 ? "item" : "items"} for ${r.students} ${r.students === 1 ? "student" : "students"}, effective ${r.effectiveDate}. Nothing changes until you confirm it.`)
      },
      onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not create the run."),
    })
  }

  return (
    <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>New promotion run</DialogTitle>
          <DialogDescription>Drafts one item for every active class enrolment, proposing the class for the student&apos;s next grade. You review each item before anything changes.</DialogDescription>
        </DialogHeader>
        <Field id="pr-date" label="Effective date" optional error={errors.effectiveDate} hint="Leave empty for the first day of next month, so no month is billed twice.">
          <Input id="pr-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); setErrors((x) => ({ ...x, effectiveDate: undefined })) }} aria-invalid={errors.effectiveDate ? true : undefined} />
        </Field>
        <Field id="pr-note" label="Note" optional error={errors.note}>
          <Textarea id="pr-note" value={note} onChange={(e) => { setNote(e.target.value); setErrors((x) => ({ ...x, note: undefined })) }} maxLength={300} rows={2} aria-invalid={errors.note ? true : undefined} />
        </Field>
        <ServerError message={serverError} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Creating…" : "Create draft"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
