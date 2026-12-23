"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { BadgeCheckIcon, Trash2Icon } from "lucide-react"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { parseSetup } from "@/hooks/promotions/promotions-form"
import { countsText, formatDay } from "@/hooks/promotions/promotions-view"
import type { FlaggedItem, RunRow } from "@/hooks/promotions/types"
import { useConfirmPromotionRun, useDiscardPromotionRun, useSetPromotionDate } from "@/hooks/promotions/use-promotion-mutations"
import { ApiError } from "@/lib/api-client"

type Shared = { open: boolean; onOpenChange: (open: boolean) => void; onDone: (message: string) => void }
const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)

/** The effective date of a draft: the day the new classes start and the old ones stop (the old class gives no access on that day). */
export function ChangeDateDialog({ run, ...shared }: Shared & { run: RunRow | null }) {
  return (
    <Dialog open={shared.open && run !== null} onOpenChange={shared.onOpenChange}>
      {run ? <DateForm key={run.id} run={run} onClose={() => shared.onOpenChange(false)} onDone={shared.onDone} /> : null}
    </Dialog>
  )
}

function DateForm({ run, onClose, onDone }: { run: RunRow; onClose: () => void; onDone: (message: string) => void }) {
  const set = useSetPromotionDate()
  const [date, setDate] = useState(run.effectiveDate)
  const [error, setError] = useState<string | undefined>()
  const [serverError, setServerError] = useState<string | null>(null)

  function submit(event: FormEvent) {
    event.preventDefault()
    setServerError(null)
    const parsed = parseSetup({ effectiveDate: date, note: "" }, { dateRequired: true })
    if (!parsed.ok) return setError(parsed.errors.effectiveDate)
    if (parsed.value.effectiveDate === run.effectiveDate) return setError("This is already the date.")
    set.mutate(
      { runId: run.id, effectiveDate: parsed.value.effectiveDate! },
      {
        onSuccess: () => {
          onClose()
          onDone(`The effective date is now ${formatDay(parsed.value.effectiveDate!)}.`)
        },
        onError: (e) => setServerError(errorText(e, "Could not change the date.")),
      }
    )
  }

  return (
    <DialogContent showCloseButton={!set.isPending} className="sm:max-w-md">
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <DialogHeader>
          <DialogTitle>Change effective date</DialogTitle>
          <DialogDescription>Now {formatDay(run.effectiveDate)}. Old classes stop giving access on this day, and the new ones start on it.</DialogDescription>
        </DialogHeader>
        <Field id="pr-new-date" label="Effective date" required error={error}>
          <Input id="pr-new-date" type="date" value={date} onChange={(e) => { setDate(e.target.value); setError(undefined) }} aria-invalid={error ? true : undefined} />
        </Field>
        <ServerError message={serverError} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={set.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={set.isPending}>
            {set.isPending ? "Saving…" : "Change date"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  )
}

/** Discarding a draft has no effect on any student; the run stays in the list as discarded. */
export function DiscardRunDialog({ run, ...shared }: Shared & { run: RunRow | null }) {
  const discard = useDiscardPromotionRun()
  const [error, setError] = useState<string | null>(null)
  return (
    <Dialog
      open={shared.open && run !== null}
      onOpenChange={(next) => {
        if (!next && discard.isPending) return
        if (!next) setError(null)
        shared.onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!discard.isPending} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Trash2Icon className="size-4" aria-hidden="true" />
            Discard run
          </DialogTitle>
          <DialogDescription>{run ? `The draft for ${formatDay(run.effectiveDate)}` : ""}</DialogDescription>
        </DialogHeader>
        <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">No student, class or invoice changes. The run stays in the list as discarded and cannot be confirmed.</div>
        <ServerError message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { setError(null); shared.onOpenChange(false) }} disabled={discard.isPending}>
            Keep draft
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={discard.isPending}
            onClick={() => {
              if (!run) return
              setError(null)
              discard.mutate(run.id, {
                onSuccess: () => {
                  shared.onOpenChange(false)
                  shared.onDone("The draft was discarded.")
                },
                onError: (e) => setError(errorText(e, "Could not discard the run.")),
              })
            }}
          >
            {discard.isPending ? "Discarding…" : "Discard run"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Confirming applies the whole run in one step and cannot be undone: every student with a non-skip item moves up a grade, moved enrolments end on the
 * effective date and start in the new class, existing invoices stay payable. If the server blocks it (a class is full, a duplicate, no fee option, a class
 * that does not serve the grade) nothing changes, the items are flagged, and they are listed here.
 */
export function ConfirmRunDialog({ run, ...shared }: Shared & { run: RunRow | null }) {
  const confirm = useConfirmPromotionRun()
  const [error, setError] = useState<string | null>(null)
  const [flagged, setFlagged] = useState<FlaggedItem[] | null>(null)
  // The draft moved on from what this dialog shows: it has to be reviewed again, so there is nothing to confirm from here.
  const [stale, setStale] = useState(false)
  const reset = () => {
    setError(null)
    setFlagged(null)
    setStale(false)
  }
  return (
    <Dialog
      open={shared.open && run !== null}
      onOpenChange={(next) => {
        if (!next && confirm.isPending) return
        if (!next) reset()
        shared.onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!confirm.isPending} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <BadgeCheckIcon className="size-4" aria-hidden="true" />
            Confirm promotion
          </DialogTitle>
          <DialogDescription>{run ? `${run.items} ${run.items === 1 ? "item" : "items"} · ${countsText(run.counts)} · effective ${formatDay(run.effectiveDate)}` : ""}</DialogDescription>
        </DialogHeader>
        {stale ? (
          <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            <p className="font-medium text-destructive">Nothing was changed. This draft was changed since you opened this.</p>
            <p className="text-muted-foreground">Close this, check the review list again, then confirm.</p>
          </div>
        ) : flagged ? (
          <div role="alert" className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm">
            <p className="font-medium text-destructive">Nothing was changed. {flagged.length === 1 ? "1 item was" : `${flagged.length} items were`} blocked and set to needs review:</p>
            <ul className="flex list-disc flex-col gap-1 pl-5">
              {flagged.map((f) => (
                <li key={f.itemId}>{f.message}</li>
              ))}
            </ul>
            <p className="text-muted-foreground">Fix each one in the review list, then confirm again.</p>
          </div>
        ) : (
          <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
            This cannot be undone. Students with a move or stay advance one grade. Moved students leave their old class on the effective date and start in the new one. Existing invoices are untouched and stay payable.
          </div>
        )}
        <ServerError message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => { reset(); shared.onOpenChange(false) }} disabled={confirm.isPending}>
            {flagged || stale ? "Close" : "Cancel"}
          </Button>
          {flagged || stale ? null : (
            <Button
              type="button"
              disabled={confirm.isPending}
              onClick={() => {
                if (!run) return
                setError(null)
                // `run` is the draft as it was on screen when Confirm was chosen, so this approves that revision and no later one.
                confirm.mutate({ runId: run.id, expectedRevision: run.revision }, {
                  onSuccess: (r) => {
                    if (r.status === "blocked") return r.changed ? setStale(true) : setFlagged(r.flagged)
                    reset()
                    shared.onOpenChange(false)
                    shared.onDone(`Promotion confirmed: ${r.studentsAdvanced} ${r.studentsAdvanced === 1 ? "student" : "students"} advanced, ${r.moved} moved, ${r.stayed} stayed, ${r.skipped} skipped.`)
                  },
                  onError: (e) => (e instanceof ApiError && e.code === "promotion_changed" ? setStale(true) : setError(errorText(e, "Could not confirm the run."))),
                })
              }}
            >
              {confirm.isPending ? "Confirming…" : "Confirm promotion"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
