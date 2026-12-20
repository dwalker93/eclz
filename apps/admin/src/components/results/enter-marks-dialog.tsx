"use client"

import { useState } from "react"
import type { FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { PencilIcon, TriangleAlertIcon } from "lucide-react"

import { Field, ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { GRADE_MAX, TEXT_MAX, marksDrafts, validateMarks } from "@/hooks/results/results-form"
import type { MarksDraft, MarksErrors } from "@/hooks/results/results-form"
import type { RosterExam, RosterRow } from "@/hooks/results/types"
import { useEnterMarks } from "@/hooks/results/use-result-mutations"
import { ApiError } from "@/lib/api-client"

/**
 * Marks for a paper exam, for the students given (the page on screen, or one student). Only the rows that changed are saved, and a student left blank
 * is skipped, never saved as zero. Changing a result that is already released needs a reason and is audited (G8, J3).
 */
export function EnterMarksDialog({
  exam,
  rows,
  open,
  onOpenChange,
  onDone,
}: {
  exam: RosterExam | null
  rows: RosterRow[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}) {
  const [saving, setSaving] = useState(false)
  return (
    <Dialog
      open={open && exam !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
    >
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PencilIcon className="size-4" aria-hidden="true" />
            Enter marks
          </DialogTitle>
          <DialogDescription>
            {exam?.title}
            {exam?.maxMarks ? ` · out of ${exam.maxMarks}` : ""}
          </DialogDescription>
        </DialogHeader>
        {open && exam ? (
          <MarksForm
            // A different set of students starts a fresh form.
            key={rows.map((r) => r.studentId).join(",")}
            exam={exam}
            rows={rows}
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

function MarksForm({ exam, rows, onSaving, onCancel, onDone }: { exam: RosterExam; rows: RosterRow[]; onSaving: (saving: boolean) => void; onCancel: () => void; onDone: (message: string) => void }) {
  const enter = useEnterMarks()
  const [start] = useState<MarksDraft[]>(() => marksDrafts(rows))
  const [drafts, setDrafts] = useState<MarksDraft[]>(start)
  const [reason, setReason] = useState("")
  const [errors, setErrors] = useState<MarksErrors>({ rows: {} })
  const [serverError, setServerError] = useState<string | null>(null)
  const saving = enter.isPending
  // The reason field appears as soon as a released result is being changed.
  const touchesReleased = drafts.some((d, i) => d.state === "released" && d.marks.trim() !== "" && (d.marks.trim() !== start[i]!.marks.trim() || d.grade.trim() !== start[i]!.grade.trim() || d.remarks.trim() !== start[i]!.remarks.trim()))

  function change(index: number, patch: Partial<MarksDraft>) {
    setDrafts((all) => all.map((d, i) => (i === index ? { ...d, ...patch } : d)))
    setErrors({ rows: {} })
    setServerError(null)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    const checked = validateMarks(start, drafts, exam.maxMarks, reason)
    if (checked.errors) {
      setErrors(checked.errors)
      return
    }
    setErrors({ rows: {} })
    setServerError(null)
    onSaving(true)
    enter.mutate(
      { examId: exam.id, input: checked.body },
      {
        onSuccess: (n) => onDone(n === 1 ? "Saved the marks of 1 student." : `Saved the marks of ${n} students.`),
        onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not save the marks."),
        onSettled: () => onSaving(false),
      }
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Student</th>
              <th className="w-28 px-3 py-2 font-medium">Marks</th>
              <th className="w-24 px-3 py-2 font-medium">Grade</th>
              <th className="px-3 py-2 font-medium">Remarks</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {drafts.map((d, i) => {
              const r = rows[i]!
              const e = errors.rows[d.studentId]
              return (
                <tr key={d.studentId} className="align-top">
                  <td className="px-3 py-2">
                    <div className="font-medium">{r.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {r.studentNo} · {r.courseName}
                      {d.state === "released" ? " · released" : ""}
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    <Input
                      inputMode="decimal"
                      value={d.marks}
                      onChange={(ev) => change(i, { marks: ev.target.value })}
                      disabled={saving}
                      aria-label={`Marks for ${r.name}`}
                      aria-invalid={e?.marks ? true : undefined}
                    />
                    {e?.marks ? <p role="alert" className="mt-1 text-xs text-destructive">{e.marks}</p> : null}
                  </td>
                  <td className="px-3 py-2">
                    <Input value={d.grade} onChange={(ev) => change(i, { grade: ev.target.value })} disabled={saving} maxLength={GRADE_MAX + 5} aria-label={`Grade for ${r.name}`} aria-invalid={e?.grade ? true : undefined} />
                    {e?.grade ? <p role="alert" className="mt-1 text-xs text-destructive">{e.grade}</p> : null}
                  </td>
                  <td className="px-3 py-2">
                    <Input value={d.remarks} onChange={(ev) => change(i, { remarks: ev.target.value })} disabled={saving} maxLength={TEXT_MAX + 20} aria-label={`Remarks for ${r.name}`} aria-invalid={e?.remarks ? true : undefined} />
                    {e?.remarks ? <p role="alert" className="mt-1 text-xs text-destructive">{e.remarks}</p> : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {touchesReleased ? (
        <div className="flex flex-col gap-3">
          <div role="note" className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>A result you are changing has already been released. The change needs a reason and is recorded in the audit log.</span>
          </div>
          <Field id="marks-reason" label="Reason for the change" required error={errors.reason}>
            <Input
              id="marks-reason"
              value={reason}
              onChange={(ev) => {
                setReason(ev.target.value)
                setErrors({ rows: {} })
              }}
              disabled={saving}
              maxLength={TEXT_MAX + 20}
              aria-invalid={errors.reason ? true : undefined}
              aria-describedby={errors.reason ? "marks-reason-error" : undefined}
            />
          </Field>
        </div>
      ) : null}

      {errors.form ? <p role="alert" className="text-sm text-destructive">{errors.form}</p> : null}
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save marks"}</Button>
      </DialogFooter>
    </form>
  )
}
