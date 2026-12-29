"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"

import { LoadState } from "@/components/billing/billing-screen"
import { Empty } from "@/components/school/shared"
import { TakeExam } from "@/components/school/take-exam"
import { api, ApiError } from "@/lib/api-client"
import { dayText } from "@/lib/billing"
import { blockedExamText, EXAM_TABS, inTab, marksText, whenText, type ExamList, type ExamRow, type ExamTab, type Paper } from "@/lib/exams"
import { useLoad } from "@/lib/use-load"

/** `sits` is the student's own portal, the only place an exam can be taken. */
export function ExamsScreen({ base, sits = false }: { base: string; sits?: boolean }) {
  const { data, error, reload } = useLoad<ExamList>(`${base}/exams`)
  const [tab, setTab] = useState<ExamTab>("coming")
  const [asking, setAsking] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null)
  const [taking, setTaking] = useState<{ paper: Paper; skew: number } | null>(null)

  if (taking) {
    return (
      <TakeExam
        key={taking.paper.attemptId}
        paper={taking.paper}
        skew={taking.skew}
        onLeave={() => {
          setTaking(null)
          reload()
        }}
      />
    )
  }
  if (!data) return <LoadState error={error} onRetry={reload} />

  async function start(id: string) {
    setStarting(true)
    setFailed(null)
    try {
      const sent = Date.now()
      const fresh = await api<ExamList>(`${base}/exams`)
      // The server's clock against this one, taken halfway through the request.
      const skew = Date.parse(fresh.now) - (sent + Date.now()) / 2
      const r = await api<{ paper: Paper }>(`/student/exams/${id}/attempts`, { method: "POST" })
      setAsking(null)
      setTaking({ paper: r.paper, skew })
    } catch (e) {
      setFailed({ id, text: e instanceof ApiError ? e.message : "Something went wrong. Try again." })
      reload()
    } finally {
      setStarting(false)
    }
  }

  const rows = data.exams.filter((e) => inTab(e, tab))
  // Soonest first for what is still to come.
  if (tab === "coming") rows.reverse()

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Which exams" className="flex flex-wrap gap-2">
        {EXAM_TABS.map((t) => (
          <Button key={t.id} size="sm" variant={tab === t.id ? "default" : "outline"} aria-pressed={tab === t.id} onClick={() => setTab(t.id)}>
            {t.label} ({data.exams.filter((e) => inTab(e, t.id)).length})
          </Button>
        ))}
      </div>
      {rows.length === 0 ? (
        <Empty text={EXAM_TABS.find((t) => t.id === tab)!.empty} />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {rows.map((e) => (
            <Card key={e.id}>
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <CardTitle>{e.title}</CardTitle>
                <Badge variant={e.state === "open" || e.state === "in_progress" ? "default" : "secondary"}>{stateText(e)}</Badge>
              </CardHeader>
              <CardContent className="flex flex-col items-start gap-2 text-sm">
                <p className="text-muted-foreground">{[e.courses.join(", "), e.mode === "paper" ? "Paper" : "Online"].filter(Boolean).join(" · ")}</p>
                {e.mode === "paper" ? (
                  <p>
                    {dayText(e.examDate!)}
                    {e.maxMarks ? ` · ${marksText(e.maxMarks)} marks` : ""}
                  </p>
                ) : (
                  <>
                    <p>
                      {whenText(e.opensAt!, data.timeZone)} to {whenText(e.closesAt!, data.timeZone)}
                    </p>
                    <p className="text-muted-foreground">
                      {[`${e.questionCount} questions`, e.maxMarks ? `${marksText(e.maxMarks)} marks` : null, e.timeLimitMinutes ? `${e.timeLimitMinutes} minutes` : null, `${e.attemptsUsed} of ${e.maxAttempts} attempts used`]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </>
                )}
                {e.result ? (
                  <div className="flex flex-col gap-1">
                    <p className="font-semibold">
                      {marksText(e.result.marks)}
                      {e.maxMarks ? ` / ${marksText(e.maxMarks)}` : ""}
                      {e.result.grade ? ` · Grade ${e.result.grade}` : ""}
                      {e.result.provisional ? <span className="ml-2 font-normal text-muted-foreground">Provisional</span> : null}
                    </p>
                    {e.result.remarks ? <p>{e.result.remarks}</p> : null}
                  </div>
                ) : e.state === "past" ? (
                  <p className="text-muted-foreground">{e.mode === "online_mcq" && e.attemptsUsed === 0 ? "Not taken." : "No result has been released yet."}</p>
                ) : null}
                {sits && blockedExamText(e.blocked) ? <p className="rounded-md border border-destructive/40 px-3 py-2 text-destructive">{blockedExamText(e.blocked)}</p> : null}
                {sits && !e.blocked && (e.state === "open" || e.state === "in_progress") ? (
                  asking === e.id ? (
                    <div className="flex flex-col items-start gap-2 rounded-md border p-3">
                      <p>
                        {e.timeLimitMinutes ? `You have ${e.timeLimitMinutes} minutes, and the time runs even if you leave the page. ` : "You can leave and come back until the exam closes. "}
                        {e.lockAnswers ? "An answer cannot be changed once you choose it." : ""}
                      </p>
                      <div className="flex gap-2">
                        <Button size="sm" disabled={starting} onClick={() => void start(e.id)}>
                          {starting ? "Starting…" : "Start now"}
                        </Button>
                        <Button size="sm" variant="outline" disabled={starting} onClick={() => setAsking(null)}>
                          Not yet
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button size="sm" disabled={starting} onClick={() => (e.state === "in_progress" ? void start(e.id) : setAsking(e.id))}>
                      {e.state === "in_progress" ? "Resume" : "Start"}
                    </Button>
                  )
                ) : null}
                {failed?.id === e.id ? (
                  <p role="alert" className="text-destructive">
                    {failed.text}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

function stateText(e: ExamRow): string {
  if (e.state === "in_progress") return "In progress"
  if (e.state === "open") return "Open now"
  if (e.state === "upcoming") return "Upcoming"
  return e.result ? "Result" : "Past"
}
