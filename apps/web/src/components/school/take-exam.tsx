"use client"

import { useEffect, useRef, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Card, CardContent } from "@workspace/ui/components/card"

import { api, ApiError } from "@/lib/api-client"
import { clockText, marksText, type Paper } from "@/lib/exams"

type Finished = { status: string; score: string | null }
const said = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")
const over = (e: unknown) => e instanceof ApiError && (e.code === "attempt_time_over" || e.code === "attempt_not_running")

/**
 * One running attempt. Each choice is saved as it is made, one request after another so they arrive in the order chosen; what is shown is what the
 * server has. The server decides when time is up: `skew` only makes the clock on screen agree with it.
 */
export function TakeExam({ paper, skew, onLeave }: { paper: Paper; skew: number; onLeave: () => void }) {
  const [saved, setSaved] = useState(() => Object.fromEntries(paper.questions.map((q) => [q.examQuestionId, q.selectedOptionKey])))
  const [choosing, setChoosing] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<Finished | null>(null)
  const [left, setLeft] = useState(() => Date.parse(paper.deadline) - (Date.now() + skew))
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  // Choices the server did not take. A ref as well, so that submitting sees a failure that happened while it was waiting.
  const unsaved = useRef<Record<string, string>>({})
  const [failedSaves, setFailedSaves] = useState<Record<string, string>>({})
  const ending = useRef(false)

  function noteSave(question: string, failedKey: string | null) {
    const { [question]: _, ...rest } = unsaved.current
    unsaved.current = failedKey === null ? rest : { ...rest, [question]: failedKey }
    setFailedSaves(unsaved.current)
  }

  /** `asked` is the student's own Submit: it does not go ahead while a choice of theirs is unsaved. A server that says the attempt is over needs no such wait. */
  async function submit(asked: boolean) {
    if (ending.current) return
    ending.current = true
    setBusy(true)
    setError(null)
    try {
      await queue.current
      if (asked && Object.keys(unsaved.current).length > 0) {
        setError("Not submitted: an answer you chose was not saved.")
        setConfirming(false)
        ending.current = false
        return
      }
      setDone(await api<Finished>(`/student/attempts/${paper.attemptId}/submit`, { method: "POST" }))
    } catch (e) {
      setError(said(e))
      ending.current = false
    } finally {
      setBusy(false)
    }
  }

  /**
   * At time up the server is asked how the attempt stands, and it ends the attempt itself if the time has really passed. Never submitted from here:
   * a device clock that jumped forward would hand in a paper that still has time.
   */
  async function checkTime() {
    try {
      const attempt = await api<Finished>(`/student/attempts/${paper.attemptId}`)
      if (attempt.status !== "in_progress") setDone({ status: attempt.status, score: attempt.score })
    } catch (e) {
      setError(said(e))
    }
  }

  const checkRef = useRef(checkTime)
  const submitRef = useRef(submit)
  useEffect(() => {
    checkRef.current = checkTime
    submitRef.current = submit
  })
  useEffect(() => {
    if (done) return
    let tries = 0
    const tick = () => {
      const ms = Date.parse(paper.deadline) - (Date.now() + skew)
      setLeft(ms)
      // Ask again every few seconds until the server says the attempt has ended.
      if (ms <= 0 && tries++ % 10 === 0) void checkRef.current()
    }
    const timer = window.setInterval(tick, 500)
    return () => window.clearInterval(timer)
  }, [paper.deadline, skew, done])

  function choose(question: string, key: string) {
    setChoosing((c) => ({ ...c, [question]: key }))
    setError(null)
    noteSave(question, null)
    queue.current = queue.current.then(async () => {
      try {
        await api(`/student/attempts/${paper.attemptId}/answers`, { method: "PUT", body: { answers: [{ examQuestionId: question, selectedOptionKey: key }] } })
        setSaved((s) => ({ ...s, [question]: key }))
        noteSave(question, null)
      } catch (e) {
        if (over(e)) void submitRef.current(false)
        else {
          noteSave(question, key)
          setError(`That answer was not saved. ${said(e)}`)
        }
      } finally {
        // Back to what the server has, unless a later choice for this question is still on its way.
        setChoosing((c) => {
          if (c[question] !== key) return c
          const { [question]: _, ...rest } = c
          return rest
        })
      }
    })
  }

  if (done) {
    return (
      <Card>
        <CardContent className="flex flex-col items-start gap-3 p-5">
          <h2 className="text-lg font-semibold">{done.status === "expired" ? "Time is up" : "Submitted"}</h2>
          <p className="text-sm">{done.status === "expired" ? "Your saved answers were handed in." : "Your answers were handed in."}</p>
          <p className="text-sm font-medium">{done.score === null ? "The score will show when results are released." : `Score: ${marksText(done.score)}`}</p>
          <Button onClick={onLeave}>Back to exams</Button>
        </CardContent>
      </Card>
    )
  }

  const answered = paper.questions.filter((q) => saved[q.examQuestionId]).length
  const saving = Object.keys(choosing).length > 0
  return (
    <section aria-label={paper.title} className="flex flex-col gap-4">
      <div className="sticky top-14 z-10 flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-background px-4 py-3">
        <div>
          <h2 className="text-base font-semibold">{paper.title}</h2>
          <p role="status" className="text-xs text-muted-foreground">
            {saving ? "Saving…" : `${answered} of ${paper.questions.length} answered and saved`}
          </p>
        </div>
        <p className="text-lg font-semibold tabular-nums" aria-label="Time left">
          {clockText(left)}
        </p>
      </div>
      {paper.lockAnswers ? <p className="text-sm text-muted-foreground">An answer cannot be changed once you choose it.</p> : null}
      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {Object.keys(failedSaves).length > 0 ? (
        <div className="flex flex-col gap-2 rounded-md border border-destructive/40 px-3 py-2 text-sm">
          <p>
            Not saved: question{" "}
            {paper.questions.flatMap((q, i) => (failedSaves[q.examQuestionId] ? [i + 1] : [])).join(", ")}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => Object.entries(failedSaves).forEach(([question, key]) => choose(question, key))}>
              Try saving again
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => {
                unsaved.current = {}
                setFailedSaves({})
                setError(null)
              }}
            >
              Discard unsaved choice
            </Button>
          </div>
        </div>
      ) : null}
      <ol className="flex flex-col gap-4">
        {paper.questions.map((q, i) => {
          const value = choosing[q.examQuestionId] ?? saved[q.examQuestionId] ?? null
          const locked = paper.lockAnswers && value !== null
          return (
            <li key={q.examQuestionId}>
              <Card>
                <CardContent className="p-4">
                  <fieldset className="flex flex-col gap-2" disabled={busy}>
                    <legend className="mb-2 text-sm font-medium">
                      {i + 1}. {q.body} <span className="text-muted-foreground">({marksText(q.marks)} marks)</span>
                    </legend>
                    {q.imageFileId ? <Picture attemptId={paper.attemptId} question={q.examQuestionId} number={i + 1} /> : null}
                    {q.options.map((o) => (
                      <label key={o.key} className="flex items-start gap-2 rounded-md border px-3 py-2 text-sm has-checked:border-primary">
                        <input type="radio" name={q.examQuestionId} className="mt-1" checked={value === o.key} disabled={locked && value !== o.key} onChange={() => choose(q.examQuestionId, o.key)} />
                        <span>{o.body}</span>
                      </label>
                    ))}
                  </fieldset>
                </CardContent>
              </Card>
            </li>
          )
        })}
      </ol>
      {confirming ? (
        <div className="flex flex-col gap-3 rounded-lg border p-4">
          <p className="text-sm">
            {answered === paper.questions.length ? "Every question is answered." : `${paper.questions.length - answered} of ${paper.questions.length} questions have no saved answer.`} You cannot change anything after
            submitting.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void submit(true)}>
              {busy ? "Submitting…" : "Submit now"}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
              Keep working
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setConfirming(true)}>Submit exam</Button>
          <Button variant="outline" onClick={() => void queue.current.then(onLeave)}>
            Leave for now
          </Button>
        </div>
      )}
    </section>
  )
}

/** The address of a picture lasts only a few minutes, so it is asked for when the question is shown, and again if it has lapsed. */
function Picture({ attemptId, question, number }: { attemptId: string; question: string; number: number }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    let cancelled = false
    api<{ url: string }>(`/student/attempts/${attemptId}/questions/${question}/image`).then(
      (r) => {
        if (cancelled) return
        setUrl(r.url)
        setFailed(false)
      },
      () => {
        if (!cancelled) setFailed(true)
      }
    )
    return () => {
      cancelled = true
    }
  }, [attemptId, question, turn])
  if (failed) {
    return (
      <p className="text-sm text-destructive">
        The picture did not load.{" "}
        <button type="button" className="underline" onClick={() => {
            // The old address is dropped, or the same lapsed picture would fail again before the new one arrives.
            setUrl(null)
            setFailed(false)
            setTurn((t) => t + 1)
          }}>
          Try again
        </button>
      </p>
    )
  }
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={`Picture for question ${number}`} className="max-h-80 w-auto max-w-full self-start rounded-md border" onError={() => setFailed(true)} /> : <p className="text-sm text-muted-foreground">Loading picture…</p>
}
