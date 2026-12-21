"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { SendIcon } from "lucide-react"

import { ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { visibilityLabels } from "@/hooks/results/results-view"
import type { RosterExam } from "@/hooks/results/types"
import { useReleaseResults } from "@/hooks/results/use-result-mutations"
import { ApiError } from "@/lib/api-client"

/** Releasing the results of a closed exam: students and parents can see them from then on, and a later change needs a reason and is audited. */
export function ReleaseResultsDialog({
  exam,
  waiting,
  open,
  onOpenChange,
  onDone,
}: {
  exam: RosterExam | null
  /** How many entered results are not released yet, among those the viewer can see; the release itself covers the whole exam. */
  waiting: number
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}) {
  const release = useReleaseResults()
  const [error, setError] = useState<string | null>(null)
  const saving = release.isPending
  return (
    <Dialog
      open={open && exam !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        if (!next) setError(null)
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SendIcon className="size-4" aria-hidden="true" />
            Release results
          </DialogTitle>
          <DialogDescription>{exam?.title}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">
            Every entered result of this exam that is not released yet will be released
          </span>
          <span className="text-muted-foreground">
            {waiting === 1 ? "1 of them is in the branches you can see" : `${waiting} of them are in the branches you can see`}; results in other branches are released too.{" "}
            {exam ? `${visibilityLabels[exam.resultsVisibility]}. ` : ""}
            Releasing cannot be undone. After release, a change to a result needs a reason and is recorded in the audit log.
          </span>
        </div>
        <ServerError message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            Not yet
          </Button>
          <Button
            type="button"
            disabled={saving || exam === null}
            onClick={() => {
              if (!exam) return
              setError(null)
              release.mutate(exam.id, {
                onSuccess: (n) => {
                  onOpenChange(false)
                  onDone(n === 1 ? "Released 1 result." : `Released ${n} results.`)
                },
                onError: (e) => setError(e instanceof ApiError ? e.message : "Could not release the results."),
              })
            }}
          >
            {saving ? "Releasing…" : "Release results"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
