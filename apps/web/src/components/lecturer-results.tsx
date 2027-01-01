"use client"

import { useSearchParams } from "next/navigation"
import { Suspense, useEffect, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { Empty, selectClass } from "@/components/school/shared"
import { api, ApiError } from "@/lib/api-client"
import { marksText } from "@/lib/exams"
import { draftOf, markEntries, type MarkDraft, type Roster, type RosterRow, type StudentResult, type TeacherExams } from "@/lib/teaching-exams"
import { useLoad } from "@/lib/use-load"

const said = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")
const PAGE = 100

export function LecturerResults() {
  return (
    <LecturerPage title="Results" description="Enter paper marks and see how students did. The office releases the results.">
      <Suspense fallback={null}>
        <Results />
      </Suspense>
    </LecturerPage>
  )
}

function Results() {
  const asked = useSearchParams().get("exam")
  // The newest hundred; an older one is reached from its own Results link.
  const { data, error, reload } = useLoad<TeacherExams>("/lecturer/exams?limit=100")
  const [chosen, setChosen] = useState<string | null>(null)
  const [unsaved, setUnsaved] = useState(false)
  if (!data) return <LoadState error={error} onRetry={reload} />
  const published = data.exams.filter((e) => e.status !== "draft")
  const id = chosen ?? asked ?? published[0]?.id
  if (!id) return <Empty text="There are no results until you publish an exam." />

  return (
    <div className="flex flex-col gap-4">
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Exam
        <select className={selectClass} value={id} disabled={unsaved} onChange={(e) => setChosen(e.target.value)}>
          {published.some((e) => e.id === id) ? null : <option value={id}>Chosen exam</option>}
          {published.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </select>
        {unsaved ? <span className="text-muted-foreground">Save or discard your marks to change the exam.</span> : null}
      </label>
      <Exam key={id} examId={id} onUnsaved={setUnsaved} />
    </div>
  )
}

function Exam({ examId, onUnsaved }: { examId: string; onUnsaved: (unsaved: boolean) => void }) {
  const [offset, setOffset] = useState(0)
  const { data, error, reload } = useLoad<Roster>(`/lecturer/exams/${examId}/roster?limit=${PAGE}&offset=${offset}`)
  // Only what has been typed; a row without a draft shows what is saved.
  const [drafts, setDrafts] = useState<Record<string, MarkDraft>>({})
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [viewing, setViewing] = useState<RosterRow | null>(null)
  // The roster as it was when marks were last saved over it: nothing is typed against it again while the new one is on the way.
  const [savedOver, setSavedOver] = useState<Roster | null>(null)
  const dirty = Object.keys(drafts).length > 0
  useEffect(() => {
    onUnsaved(dirty)
    return () => onUnsaved(false)
  }, [dirty, onUnsaved])
  if (!data) return <LoadState error={error} onRetry={reload} />

  const { exam, rows, summary } = data
  const paper = exam.mode === "paper"
  const max = exam.maxMarks ?? "0"
  const locked = saving || data === savedOver

  async function save() {
    const { entries, problem } = markEntries(rows, drafts, max)
    setMessage(null)
    setProblem(problem)
    if (!entries) return
    if (entries.length === 0) return setDrafts({})
    setSaving(true)
    try {
      await api(`/lecturer/exams/${examId}/marks`, { method: "POST", body: { entries } })
      setDrafts({})
      setMessage("Marks saved.")
      setSavedOver(data ?? null)
      reload()
    } catch (e) {
      // What was typed stays, to be sent again.
      setProblem(said(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-muted-foreground">
        {[
          `${summary.entered} of ${summary.students} with marks`,
          `${summary.released} released`,
          summary.average ? `Average ${marksText(summary.average)}` : null,
          summary.highest ? `Highest ${marksText(summary.highest)}` : null,
          exam.maxMarks ? `Out of ${marksText(exam.maxMarks)}` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {rows.length === 0 ? <Empty text="No students are on this exam." /> : null}
      <ul className="flex flex-col divide-y rounded-lg border">
        {rows.map((r) => {
          const d = drafts[r.studentId] ?? draftOf(r)
          const set = (part: Partial<MarkDraft>) => {
            setMessage(null)
            setDrafts({ ...drafts, [r.studentId]: { ...d, ...part } })
          }
          return (
            <li key={r.studentId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3" aria-label={r.name}>
              <div className="min-w-0">
                <p className="text-sm font-medium">
                  {r.name} <span className="font-normal text-muted-foreground">{r.studentNo}</span>
                </p>
                <p className="text-sm text-muted-foreground">{[r.courseName, !paper ? `${r.attempts} attempt${r.attempts === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}</p>
              </div>
              {paper && r.state !== "released" ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input className="w-20" inputMode="decimal" aria-label={`Marks for ${r.name}`} placeholder="Marks" disabled={locked} value={d.marks} onChange={(e) => set({ marks: e.target.value })} />
                  <Input className="w-20" maxLength={10} aria-label={`Grade for ${r.name}`} placeholder="Grade" disabled={locked} value={d.grade} onChange={(e) => set({ grade: e.target.value })} />
                  <Input className="w-40" maxLength={300} aria-label={`Remarks for ${r.name}`} placeholder="Remarks" disabled={locked} value={d.remarks} onChange={(e) => set({ remarks: e.target.value })} />
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="tabular-nums">{r.marks === null ? "No result" : `${marksText(r.marks)}${r.grade ? ` · ${r.grade}` : ""}`}</span>
                  {r.state === "released" ? <Badge variant="secondary">Released</Badge> : null}
                  {!paper && (r.attempts > 0 || r.marks !== null) ? (
                    <Button size="sm" variant="outline" aria-label={`Answers of ${r.name}`} onClick={() => setViewing(r)}>
                      Answers
                    </Button>
                  ) : null}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {paper && summary.released > 0 ? <p className="text-sm text-muted-foreground">Ask the office to change a released result.</p> : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-sm">
          {message}
        </p>
      ) : null}
      {paper && rows.length > 0 ? (
        <div className="flex gap-2">
          <Button disabled={saving || !dirty} onClick={() => void save()}>
            {saving ? "Saving…" : "Save marks"}
          </Button>
          {dirty ? (
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => {
                setDrafts({})
                setProblem(null)
              }}
            >
              Discard changes
            </Button>
          ) : null}
        </div>
      ) : null}
      {data.total > PAGE ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={offset === 0 || dirty} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            Previous
          </Button>
          <span>
            {offset + 1}–{offset + rows.length} of {data.total}
          </span>
          <Button size="sm" variant="outline" disabled={offset + PAGE >= data.total || dirty} onClick={() => setOffset(offset + PAGE)}>
            Next
          </Button>
        </div>
      ) : null}
      {viewing ? <Answers examId={examId} row={viewing} onClose={() => setViewing(null)} /> : null}
    </div>
  )
}

function Answers({ examId, row, onClose }: { examId: string; row: RosterRow; onClose: () => void }) {
  const { data, error, reload } = useLoad<StudentResult>(`/lecturer/exams/${examId}/students/${row.studentId}`)
  return (
    <Dialog open onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{row.name}</DialogTitle>
          <DialogDescription>The answers of the attempt that counts.</DialogDescription>
        </DialogHeader>
        {!data ? (
          <LoadState error={error} onRetry={reload} />
        ) : (
          <div className="flex flex-col gap-3 text-sm">
            <ul>
              {data.attempts.map((a) => (
                <li key={a.id}>
                  Attempt {a.attemptNo}: {a.status === "in_progress" ? "in progress" : a.score === null ? "no score" : marksText(a.score)}
                  {a.counted ? " (counts)" : ""}
                </li>
              ))}
            </ul>
            {data.answers.length === 0 ? <Empty text="No finished attempt yet." /> : null}
            {data.answers.map((a) => (
              <section key={a.position} className="rounded-md border p-3">
                <p className="font-medium break-words">
                  {a.position}. {a.body}
                </p>
                <p className="text-muted-foreground">
                  {a.awarded === null ? "0" : marksText(a.awarded)} of {marksText(a.marks)}
                </p>
                <ul>
                  {a.options.map((o) => (
                    <li key={o.key} className="break-words">
                      {o.key}. {o.body}
                      {o.isCorrect ? " — right answer" : ""}
                      {a.selected === o.key ? " — chosen" : ""}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
