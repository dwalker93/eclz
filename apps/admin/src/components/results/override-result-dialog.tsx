"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { TriangleAlertIcon, WrenchIcon } from "lucide-react"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { TEXT_MAX, validateOverride } from "@/hooks/results/results-form"
import type { OverrideDraft, OverrideErrors } from "@/hooks/results/results-form"
import type { ResultDetail } from "@/hooks/results/types"
import { useOverrideResult } from "@/hooks/results/use-result-mutations"
import { ApiError } from "@/lib/api-client"

/** Changing a released online result by hand (G8). A reason is always needed, the change is audited, and the result is no longer recomputed from attempts. */
export function OverrideResultDialog({
  detail,
  open,
  onOpenChange,
  onDone,
}: {
  detail: ResultDetail | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open && detail !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <WrenchIcon className="size-4" aria-hidden="true" />
            Change released result
          </DialogTitle>
          <DialogDescription>
            {detail?.student.name} · {detail?.exam.title}
          </DialogDescription>
        </DialogHeader>
        {open && detail ? (
          <OverrideForm
            key={`${detail.exam.id}:${detail.student.id}`}
            detail={detail}
            onSaving={setSaving}
            onCancel={() => onOpenChange(false)}
            onDone={(message) => {
              onOpenChange(false)
              onDone(message)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function OverrideForm({ detail, onSaving, onCancel, onDone }: { detail: ResultDetail; onSaving: (saving: boolean) => void; onCancel: () => void; onDone: (message: string) => void }) {
  const override = useOverrideResult()
  const [draft, setDraft] = useState<OverrideDraft>({ marks: detail.result?.marks ?? "", remarks: detail.result?.remarks ?? "", reason: "" })
  const [errors, setErrors] = useState<OverrideErrors>({})
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = override.isPending

  function change(patch: Partial<OverrideDraft>, clear: (keyof OverrideErrors)[]) {
    setDraft((d) => ({ ...d, ...patch }))
    setErrors((e) => {
      const next = { ...e }
      for (const key of clear) delete next[key]
      return next
    })
    setServerError(null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const checked = validateOverride(draft, detail.student.id, detail.exam.maxMarks)
    if (checked.errors) {
      setErrors(checked.errors)
      return
    }
    setErrors({})
    setServerError(null)
    onSaving(true)
    override.mutate(
      { examId: detail.exam.id, input: checked.body },
      {
        onSuccess: (r) => onDone(`Changed ${detail.student.name}'s result to ${r.marks}.`),
        onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not change the result."),
        onSettled: () => onSaving(false),
      }
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div role="note" className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
        <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
        <span>
          This result is already released. The change is recorded in the audit log with your reason, and the result is no longer recomputed from the attempts.
          {detail.exam.maxMarks ? ` Marks are out of ${detail.exam.maxMarks}.` : ""}
        </span>
      </div>
      <Field id="override-marks" label="Marks" required error={errors.marks}>
        <Input id="override-marks" inputMode="decimal" value={draft.marks} onChange={(e) => change({ marks: e.target.value }, ["marks"])} disabled={saving} aria-invalid={errors.marks ? true : undefined} aria-describedby={errors.marks ? "override-marks-error" : undefined} />
      </Field>
      <Field id="override-remarks" label="Remarks" optional error={errors.remarks}>
        <Input id="override-remarks" value={draft.remarks} onChange={(e) => change({ remarks: e.target.value }, ["remarks"])} disabled={saving} maxLength={TEXT_MAX + 20} aria-invalid={errors.remarks ? true : undefined} aria-describedby={errors.remarks ? "override-remarks-error" : undefined} />
      </Field>
      <Field id="override-reason" label="Reason for the change" required error={errors.reason}>
        <Input id="override-reason" value={draft.reason} onChange={(e) => change({ reason: e.target.value }, ["reason"])} disabled={saving} maxLength={TEXT_MAX + 20} aria-invalid={errors.reason ? true : undefined} aria-describedby={errors.reason ? "override-reason-error" : undefined} />
      </Field>
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Change result"}</Button>
      </DialogFooter>
    </form>
  )
}
