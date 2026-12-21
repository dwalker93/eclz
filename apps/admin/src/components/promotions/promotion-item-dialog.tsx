"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Textarea } from "@workspace/ui/components/textarea"

import { Field, SelectField, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { parseItemDecision } from "@/hooks/promotions/promotions-form"
import { classText, decisionLabels, seatsText } from "@/hooks/promotions/promotions-view"
import type { Decision, ReviewItem } from "@/hooks/promotions/types"
import { useUpdatePromotionItem } from "@/hooks/promotions/use-promotion-mutations"
import { usePromotionTargets } from "@/hooks/promotions/use-promotions"
import { ApiError } from "@/lib/api-client"

const decisionOptions = (Object.entries(decisionLabels) as [Decision, string][]).map(([value, label]) => ({ value, label }))

/** One item of a draft: the decision, the class to move to (only the classes the server says are allowed) and a note. */
export function PromotionItemDialog({ runId, item, open, onOpenChange, onDone }: { runId: string; item: ReviewItem | null; open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }) {
  return (
    <Dialog open={open && item !== null} onOpenChange={onOpenChange}>
      {item ? <ItemForm key={item.id} runId={runId} item={item} onClose={() => onOpenChange(false)} onDone={onDone} /> : null}
    </Dialog>
  )
}

function ItemForm({ runId, item, onClose, onDone }: { runId: string; item: ReviewItem; onClose: () => void; onDone: (message: string) => void }) {
  const update = useUpdatePromotionItem()
  const [decision, setDecision] = useState<Decision>(item.decision)
  const [toCourseId, setToCourseId] = useState<string>(item.to?.courseId ?? "")
  const [note, setNote] = useState(item.note ?? "")
  const [error, setError] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const targets = usePromotionTargets(runId, item.from ? item.id : null)
  const saving = update.isPending
  const hasClass = item.from !== null

  function submit(event: FormEvent) {
    event.preventDefault()
    setServerError(null)
    const parsed = parseItemDecision({ decision, toCourseId: toCourseId || null, note })
    if (!parsed.ok) return setError(parsed.error)
    update.mutate(
      { runId, itemId: item.id, ...parsed.value },
      {
        onSuccess: () => {
          onClose()
          onDone(`${item.studentName}: ${decisionLabels[parsed.value.decision].toLowerCase()}.`)
        },
        onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not save the item."),
      }
    )
  }

  return (
    <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>Edit item</DialogTitle>
          <DialogDescription>
            {item.studentName} · {item.gradeFrom ?? "No grade"}
            {item.gradeTo ? ` to ${item.gradeTo}` : ""}
            {item.from ? ` · now in ${classText(item.from)}` : " · no class enrolment"}
          </DialogDescription>
        </DialogHeader>
        <Field id="pi-decision" label="Decision" required>
          <SelectField
            id="pi-decision"
            value={decision}
            disabled={saving}
            options={decisionOptions.filter((o) => hasClass || o.value !== "move")}
            onChange={(v) => {
              setDecision(v)
              setError(null)
            }}
          />
        </Field>
        {decision === "move" ? (
          <Field id="pi-target" label="Move to" required error={error ?? undefined} hint={targets.isError ? "The classes could not be loaded." : undefined}>
            <SelectField
              id="pi-target"
              value={toCourseId}
              placeholder={targets.isPending ? "Loading classes…" : "Choose a class"}
              invalid={Boolean(error)}
              disabled={saving || targets.isPending}
              options={(targets.data?.targets ?? []).map((t) => ({ value: t.courseId, label: [classText(t), seatsText(t)].filter(Boolean).join(" · ") }))}
              onChange={(v) => {
                setToCourseId(v)
                setError(null)
              }}
            />
          </Field>
        ) : null}
        <Field id="pi-note" label="Note" optional>
          <Textarea id="pi-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} rows={2} />
        </Field>
        {error && decision !== "move" ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <ServerError message={serverError} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Save item"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}
