"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { ArrowDownIcon, ArrowUpIcon, ListChecksIcon, PlusIcon, SearchIcon, Trash2Icon } from "lucide-react"

import { ServerError } from "@/components/fee-structures/fee-structure-form-dialog"
import { MAX_QUESTIONS, addQuestion, moveQuestion, pickedChanged, pickedProblem, questionsBody, removeQuestion, setMarks, totalText } from "@/hooks/exams/exam-form"
import type { PickedQuestion } from "@/hooks/exams/exam-form"
import { QUESTION_PAGE_SIZE, pageCount } from "@/hooks/exams/exam-view"
import type { ExamDetail } from "@/hooks/exams/types"
import { useSetExamQuestions } from "@/hooks/exams/use-exam-mutations"
import { useBankQuestions } from "@/hooks/exams/use-exams"
import { ApiError } from "@/lib/api-client"

/** Chooses and orders the questions of a draft online exam from its lecturer's bank, with the marks each is worth. */
export function ExamQuestionsDialog({
  detail,
  open,
  onOpenChange,
  onDone,
}: {
  detail: ExamDetail | null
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
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ListChecksIcon className="size-4" aria-hidden="true" />
            Exam questions
          </DialogTitle>
          <DialogDescription>
            {detail?.exam.title} · questions of {detail?.exam.lecturerName}. They are frozen when the exam is published.
          </DialogDescription>
        </DialogHeader>
        {open && detail ? (
          <QuestionsForm
            key={detail.exam.id}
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

function QuestionsForm({
  detail,
  onSaving,
  onCancel,
  onDone,
}: {
  detail: ExamDetail
  onSaving: (saving: boolean) => void
  onCancel: () => void
  onDone: (message: string) => void
}) {
  const save = useSetExamQuestions()
  const [picked, setPicked] = useState<PickedQuestion[]>(() => detail.questions.map((q) => ({ questionId: q.questionId, body: q.body, marks: q.marks })))
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [problem, setProblem] = useState<string | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const bank = useBankQuestions(detail.exam.lecturerId, search, page)
  const saving = save.isPending
  const changed = pickedChanged(detail.questions, picked)

  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const settled = bank.data !== undefined && !bank.isPlaceholderData
  const bankError = bank.error ? (bank.error instanceof ApiError ? bank.error.message : "Could not load the questions.") : null
  const pages = bank.data ? pageCount(bank.data.total, QUESTION_PAGE_SIZE) : 1

  function edit(next: PickedQuestion[]) {
    setPicked(next)
    setProblem(null)
    setServerError(null)
  }

  function submit() {
    if (saving) return
    const p = pickedProblem(picked)
    if (p) {
      setProblem(p)
      return
    }
    setServerError(null)
    onSaving(true)
    save.mutate(
      { id: detail.exam.id, input: questionsBody(picked) },
      {
        onSuccess: () => onDone(`Questions saved: ${picked.length}, ${totalText(picked)} marks in all.`),
        onError: (e) => setServerError(e instanceof ApiError ? e.message : "Could not save the questions."),
        onSettled: () => onSaving(false),
      }
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-2" aria-label="Questions in the exam">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">In this exam</h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            {picked.length} of {MAX_QUESTIONS} · {totalText(picked)} marks
          </span>
        </div>
        {picked.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">No questions yet. Add them from the bank below.</p>
        ) : (
          <ol className="flex flex-col divide-y rounded-lg border">
            {picked.map((p, i) => (
              <li key={p.questionId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
                <span className="w-6 text-xs text-muted-foreground tabular-nums">{i + 1}.</span>
                <span className="min-w-0 flex-1 basis-48 truncate" title={p.body}>
                  {p.body}
                </span>
                <label className="flex items-center gap-1 text-xs text-muted-foreground">
                  Marks
                  <Input
                    value={p.marks}
                    onChange={(e) => edit(setMarks(picked, p.questionId, e.target.value))}
                    inputMode="decimal"
                    disabled={saving}
                    aria-label={`Marks for question ${i + 1}`}
                    className="h-8 w-20"
                  />
                </label>
                <Button variant="ghost" size="icon-sm" disabled={saving || i === 0} onClick={() => edit(moveQuestion(picked, p.questionId, -1))} aria-label={`Move question ${i + 1} up`}>
                  <ArrowUpIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  disabled={saving || i === picked.length - 1}
                  onClick={() => edit(moveQuestion(picked, p.questionId, 1))}
                  aria-label={`Move question ${i + 1} down`}
                >
                  <ArrowDownIcon />
                </Button>
                <Button variant="ghost" size="icon-sm" disabled={saving} onClick={() => edit(removeQuestion(picked, p.questionId))} aria-label={`Remove question ${i + 1}`}>
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="flex flex-col gap-2" aria-label="Question bank">
        <h3 className="text-sm font-semibold">Question bank</h3>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search the question text" aria-label="Search questions" maxLength={100} className="pl-8" />
        </div>
        {bankError ? (
          <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
            <span>{bankError}</span>
            <Button variant="outline" size="sm" onClick={() => void bank.refetch()}>
              Try again
            </Button>
          </div>
        ) : !settled ? (
          <p role="status" className="rounded-lg border p-4 text-sm text-muted-foreground">
            Loading questions…
          </p>
        ) : bank.data!.questions.length === 0 ? (
          <p className="rounded-lg border p-4 text-sm text-muted-foreground">{search ? "No question matches the search." : "This lecturer has no questions in the bank yet."}</p>
        ) : (
          <>
            <ul className="flex flex-col divide-y rounded-lg border">
              {bank.data!.questions.map((q) => {
                const isPicked = picked.some((p) => p.questionId === q.id)
                return (
                  <li key={q.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2">{q.body}</span>
                      <span className="text-xs text-muted-foreground">
                        {q.optionCount} options · {q.defaultMarks} marks
                      </span>
                    </span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={saving || isPicked || picked.length >= MAX_QUESTIONS}
                      onClick={() => edit(addQuestion(picked, q))}
                      aria-label={isPicked ? "Already in the exam" : `Add question: ${q.body.slice(0, 40)}`}
                    >
                      <PlusIcon data-icon="inline-start" />
                      {isPicked ? "Added" : "Add"}
                    </Button>
                  </li>
                )
              })}
            </ul>
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span className="tabular-nums">
                Page {Math.min(page, pages - 1) + 1} of {pages} · {bank.data!.total} questions
              </span>
              <span className="flex gap-2">
                <Button variant="outline" size="sm" disabled={page === 0 || bank.isFetching} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <Button variant="outline" size="sm" disabled={page + 1 >= pages || bank.isFetching} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </span>
            </div>
          </>
        )}
      </section>

      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <ServerError message={serverError} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button type="button" onClick={submit} disabled={saving || !changed}>
          {saving ? "Saving…" : "Save questions"}
        </Button>
      </DialogFooter>
    </div>
  )
}
