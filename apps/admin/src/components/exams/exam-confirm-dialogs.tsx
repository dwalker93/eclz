"use client"

import { useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { LockIcon, SendIcon } from "lucide-react"

import { ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { useCloseExam, usePublishExam } from "@/hooks/exams/use-exam-mutations"
import type { ExamRow } from "@/hooks/exams/types"
import { ApiError } from "@/lib/api-client"

type DoneHandler = (message: string) => void

const errorText = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

type Props = { exam: ExamRow | null; open: boolean; onOpenChange: (open: boolean) => void; onDone: DoneHandler }

/** Publishing a draft: the questions are frozen and the enrolled students are told. */
export function PublishExamDialog({ exam, open, onOpenChange, onDone }: Props) {
  const publish = usePublishExam()
  const [error, setError] = useState<string | null>(null)
  const saving = publish.isPending
  // Every way out (the buttons, Escape, the backdrop) clears the last error with it.
  const cancel = () => {
    setError(null)
    onOpenChange(false)
  }
  return (
    <Dialog
      open={open && exam !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        if (next) onOpenChange(next)
        else cancel()
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <SendIcon className="size-4" aria-hidden="true" />
            Publish exam
          </DialogTitle>
          <DialogDescription>{exam?.title}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">Publishing cannot be undone</span>
          <span className="text-muted-foreground">
            {exam?.mode === "online_mcq"
              ? `The ${plural(exam.questionCount, "question", "questions")} and their answers are copied into the exam and frozen: later edits in the question bank never change it, and the questions cannot be changed here either. The total marks become the sum of the question marks. `
              : "The exam is opened for marking once it has been sat. "}
            Students enrolled in the attached courses are notified.
          </span>
        </div>
        <ServerError message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={cancel} disabled={saving}>
            Keep as draft
          </Button>
          <Button
            type="button"
            disabled={saving || exam === null}
            onClick={() => {
              if (!exam) return
              setError(null)
              publish.mutate(exam.id, {
                onSuccess: (r) => {
                  onOpenChange(false)
                  onDone(`Published. ${plural(r.notifications, "student was", "students were")} notified.`)
                },
                onError: (e) => setError(errorText(e, "Could not publish the exam.")),
              })
            }}
          >
            {saving ? "Publishing…" : "Publish"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Closing a published exam: nothing can change a result afterwards. Needs only the exam's id and title, so the Results screen can use it too. */
export function CloseExamDialog({ exam, open, onOpenChange, onDone }: Omit<Props, "exam"> & { exam: Pick<ExamRow, "id" | "title"> | null }) {
  const close = useCloseExam()
  const [error, setError] = useState<string | null>(null)
  const saving = close.isPending
  const cancel = () => {
    setError(null)
    onOpenChange(false)
  }
  return (
    <Dialog
      open={open && exam !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        if (next) onOpenChange(next)
        else cancel()
      }}
    >
      <DialogContent showCloseButton={!saving} className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <LockIcon className="size-4" aria-hidden="true" />
            Close exam
          </DialogTitle>
          <DialogDescription>{exam?.title}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-1 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
          <span className="font-medium">Closing ends the exam now</span>
          <span className="text-muted-foreground">
            No student can start or continue an attempt. An attempt still running is ended and graded from the answers saved so far. Results can be released once
            the exam is closed.
          </span>
        </div>
        <ServerError message={error} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={cancel} disabled={saving}>
            Keep open
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={saving || exam === null}
            onClick={() => {
              if (!exam) return
              setError(null)
              close.mutate(exam.id, {
                onSuccess: (r) => {
                  onOpenChange(false)
                  onDone(r.expired > 0 ? `Closed. ${plural(r.expired, "running attempt was", "running attempts were")} ended and graded.` : "Closed.")
                },
                onError: (e) => setError(errorText(e, "Could not close the exam.")),
              })
            }}
          >
            {saving ? "Closing…" : "Close exam"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
