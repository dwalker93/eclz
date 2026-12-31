"use client"

import Link from "next/link"
import { useState } from "react"
import type { FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@workspace/ui/components/dialog"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { Empty, selectClass } from "@/components/school/shared"
import { api, ApiError } from "@/lib/api-client"
import { dayText } from "@/lib/billing"
import { whenText } from "@/lib/exams"
import { marksText } from "@/lib/exams"
import type { TaughtCourse } from "@/lib/teaching"
import { instantInZone, modeText, positiveMarks, statusText, type Bank, type ExamDetail, type TeacherExam, type TeacherExams } from "@/lib/teaching-exams"
import { useLoad } from "@/lib/use-load"

const said = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")
const PAGE = 20

export function LecturerExams() {
  return (
    <LecturerPage title="Exams" description="Online and paper exams for your courses. The office releases the results.">
      <Exams />
    </LecturerPage>
  )
}

function Exams() {
  const [offset, setOffset] = useState(0)
  const { data, error, reload } = useLoad<TeacherExams>(`/lecturer/exams?limit=${PAGE}&offset=${offset}`)
  const [seen, setSeen] = useState<TeacherExams>()
  if (data && data !== seen) setSeen(data)
  const view = data ?? seen
  const [adding, setAdding] = useState(false)
  if (!view) return <LoadState error={error} onRetry={reload} />

  return (
    <div className="flex flex-col gap-4">
      {data === undefined && error ? <LoadState error={error} onRetry={reload} /> : null}
      <Button className="self-end" onClick={() => setAdding(true)}>
        New exam
      </Button>
      {view.exams.length === 0 ? <Empty text="You have no exams yet." /> : null}
      <ul className="flex flex-col gap-3">
        {view.exams.map((e) => (
          <Exam key={e.id} exam={e} timeZone={view.timeZone} onChanged={reload} />
        ))}
      </ul>
      {view.total > PAGE ? (
        <div className="flex items-center justify-between gap-2 text-sm">
          <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>
            Previous
          </Button>
          <span>
            {offset + 1}–{offset + view.exams.length} of {view.total}
          </span>
          <Button size="sm" variant="outline" disabled={offset + PAGE >= view.total} onClick={() => setOffset(offset + PAGE)}>
            Next
          </Button>
        </div>
      ) : null}
      {adding ? (
        <NewExam
          timeZone={view.timeZone}
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false)
            setOffset(0)
            reload()
          }}
        />
      ) : null}
    </div>
  )
}

function Exam({ exam, timeZone, onChanged }: { exam: TeacherExam; timeZone: string; onChanged: () => void }) {
  const [asking, setAsking] = useState<"publish" | "close" | null>(null)
  const [choosing, setChoosing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const online = exam.mode === "online_mcq"

  async function act(step: "publish" | "close") {
    setBusy(true)
    setError(null)
    try {
      await api(`/lecturer/exams/${exam.id}/${step}`, { method: "POST" })
    } catch (e) {
      setError(said(e))
    } finally {
      setBusy(false)
      setAsking(null)
      onChanged()
    }
  }

  return (
    <li className="flex flex-col gap-3 rounded-lg border p-4" aria-label={exam.title}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold break-words">{exam.title}</h2>
          <p className="text-sm text-muted-foreground">
            {[modeText[exam.mode], exam.courses.map((c) => c.name).join(", "), exam.maxMarks ? `${marksText(exam.maxMarks)} marks` : null, online ? `${exam.questionCount} question${exam.questionCount === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ")}
          </p>
          <p className="text-sm">
            {online && exam.opensAt && exam.closesAt ? `${whenText(exam.opensAt, timeZone)} to ${whenText(exam.closesAt, timeZone)}` : exam.examDate ? dayText(exam.examDate) : null}
          </p>
        </div>
        <Badge variant={exam.status === "published" ? "default" : "secondary"}>{statusText[exam.status]}</Badge>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {asking ? (
        <div className="flex flex-col items-start gap-2 rounded-md border p-3 text-sm">
          <p>{asking === "publish" ? "Students will see this exam. It cannot be changed or unpublished afterwards." : online ? "Closing ends every attempt still running. It cannot be opened again." : "Closing tells the office the marks are ready. It cannot be opened again."}</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={() => void act(asking)}>
              {asking === "publish" ? "Yes, publish" : "Yes, close it"}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(null)}>
              No
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {exam.status === "draft" && online ? (
            <Button size="sm" variant="outline" onClick={() => setChoosing(true)} aria-label={`Questions of ${exam.title}`}>
              Questions
            </Button>
          ) : null}
          {exam.status === "draft" ? (
            <Button size="sm" onClick={() => setAsking("publish")} aria-label={`Publish ${exam.title}`}>
              Publish
            </Button>
          ) : (
            <Link href={`/portal/lecturer/results?exam=${exam.id}`} className="self-center text-sm font-medium underline underline-offset-4" aria-label={`Results of ${exam.title}`}>
              Results
            </Link>
          )}
          {exam.status === "published" ? (
            <Button size="sm" variant="outline" onClick={() => setAsking("close")} aria-label={`Close ${exam.title}`}>
              Close
            </Button>
          ) : null}
        </div>
      )}
      {choosing ? (
        <ChooseQuestions
          exam={exam}
          onClose={() => setChoosing(false)}
          onSaved={() => {
            setChoosing(false)
            onChanged()
          }}
        />
      ) : null}
    </li>
  )
}

function NewExam({ timeZone, onClose, onSaved }: { timeZone: string; onClose: () => void; onSaved: () => void }) {
  const taught = useLoad<{ courses: TaughtCourse[] }>("/lecturer/teaching/courses")
  const [title, setTitle] = useState("")
  const [mode, setMode] = useState<"online_mcq" | "paper">("online_mcq")
  const [courses, setCourses] = useState<string[]>([])
  const [opens, setOpens] = useState("")
  const [closes, setCloses] = useState("")
  const [minutes, setMinutes] = useState("")
  const [attempts, setAttempts] = useState("1")
  const [shuffle, setShuffle] = useState(false)
  const [visibility, setVisibility] = useState<"manual" | "immediate">("manual")
  const [date, setDate] = useState("")
  const [marks, setMarks] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function save(e: FormEvent) {
    e.preventDefault()
    const online = mode === "online_mcq"
    const opensAt = online ? instantInZone(opens, timeZone) : null
    const closesAt = online ? instantInZone(closes, timeZone) : null
    const whole = (v: string, max: number) => /^\d{1,4}$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= max
    const found = !title.trim()
      ? "Enter a title."
      : courses.length === 0
        ? "Choose at least one course."
        : online
          ? !opensAt || !closesAt
            ? "Enter when the exam opens and closes."
            : closesAt <= opensAt
              ? "The exam must close after it opens."
              : !whole(attempts, 20)
                ? "Attempts must be a whole number from 1 to 20."
                : minutes.trim() && !whole(minutes, 1440)
                  ? "The time limit must be from 1 to 1440 minutes, or empty."
                  : null
          : !date
            ? "Enter the date of the paper."
            : !positiveMarks(marks)
              ? "Enter the total marks."
              : null
    setProblem(found)
    if (found) return
    setSaving(true)
    try {
      await api("/lecturer/exams", {
        method: "POST",
        body: {
          title: title.trim(),
          mode,
          courseIds: courses,
          ...(online
            ? { opensAt, closesAt, maxAttempts: Number(attempts), shuffleQuestions: shuffle, resultsVisibility: visibility, ...(minutes.trim() ? { timeLimitMinutes: Number(minutes) } : {}) }
            : { examDate: date, maxMarks: marks.trim() }),
        },
      })
      onSaved()
    } catch (err) {
      setProblem(said(err))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(next) => (!next && !saving ? onClose() : undefined)}>
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New exam</DialogTitle>
          <DialogDescription>It starts as a draft that students cannot see. These settings cannot be changed later.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save} noValidate className="flex flex-col gap-4">
          <div className="flex flex-col gap-1">
            <Label htmlFor="exam-title">Title</Label>
            <Input id="exam-title" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor="exam-mode">Kind</Label>
            <select id="exam-mode" className={selectClass} value={mode} onChange={(e) => setMode(e.target.value as "online_mcq" | "paper")}>
              <option value="online_mcq">Online, multiple choice</option>
              <option value="paper">Paper</option>
            </select>
          </div>
          <fieldset className="flex flex-col gap-1 text-sm">
            <legend className="mb-1 font-medium">Courses</legend>
            {!taught.data ? <LoadState error={taught.error} onRetry={taught.reload} /> : null}
            {taught.data?.courses.map((c) => (
              <label key={c.id} className="flex items-center gap-2">
                <input type="checkbox" checked={courses.includes(c.id)} onChange={() => setCourses(courses.includes(c.id) ? courses.filter((x) => x !== c.id) : [...courses, c.id])} />
                {c.name} <span className="text-muted-foreground">{c.branchName}</span>
              </label>
            ))}
          </fieldset>
          {mode === "online_mcq" ? (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor="exam-opens">Opens</Label>
                <Input id="exam-opens" type="datetime-local" value={opens} onChange={(e) => setOpens(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="exam-closes">Closes</Label>
                <Input id="exam-closes" type="datetime-local" value={closes} onChange={(e) => setCloses(e.target.value)} />
                <p className="text-sm text-muted-foreground">Times are {timeZone} time.</p>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="exam-minutes">Time limit in minutes (optional)</Label>
                <Input id="exam-minutes" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="exam-attempts">Attempts</Label>
                <Input id="exam-attempts" inputMode="numeric" value={attempts} onChange={(e) => setAttempts(e.target.value)} />
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={shuffle} onChange={(e) => setShuffle(e.target.checked)} />
                Shuffle the question order
              </label>
              <div className="flex flex-col gap-1">
                <Label htmlFor="exam-visibility">Students see their score</Label>
                <select id="exam-visibility" className={selectClass} value={visibility} onChange={(e) => setVisibility(e.target.value as "manual" | "immediate")}>
                  <option value="manual">When the office releases it</option>
                  <option value="immediate">As soon as they finish</option>
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-col gap-1">
                <Label htmlFor="exam-date">Date</Label>
                <Input id="exam-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="exam-marks">Total marks</Label>
                <Input id="exam-marks" inputMode="decimal" value={marks} onChange={(e) => setMarks(e.target.value)} />
              </div>
            </>
          )}
          {problem ? (
            <p role="alert" className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Create draft"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

type Picked = { questionId: string; body: string; marks: string }

function ChooseQuestions({ exam, onClose, onSaved }: { exam: TeacherExam; onClose: () => void; onSaved: () => void }) {
  const [saving, setSaving] = useState(false)
  const detail = useLoad<ExamDetail>(`/lecturer/exams/${exam.id}`)
  return (
    <Dialog open onOpenChange={(next) => (!next && !saving ? onClose() : undefined)}>
      <DialogContent showCloseButton={!saving} className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Questions of {exam.title}</DialogTitle>
          <DialogDescription>They are asked in the order listed.</DialogDescription>
        </DialogHeader>
        {detail.data ? (
          <Picker examId={exam.id} start={detail.data.questions} saving={saving} setSaving={setSaving} onClose={onClose} onSaved={onSaved} />
        ) : (
          <LoadState error={detail.error} onRetry={detail.reload} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function Picker({ examId, start, saving, setSaving, onClose, onSaved }: { examId: string; start: Picked[]; saving: boolean; setSaving: (v: boolean) => void; onClose: () => void; onSaved: () => void }) {
  const [picked, setPicked] = useState<Picked[]>(() => start.map((q) => ({ questionId: q.questionId, body: q.body, marks: marksText(q.marks) })))
  const [q, setQ] = useState("")
  const bank = useLoad<Bank>(`/lecturer/questions?limit=50${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`)
  const [problem, setProblem] = useState<string | null>(null)
  const rest = bank.data?.questions.filter((row) => !picked.some((p) => p.questionId === row.id))

  function move(i: number, by: -1 | 1) {
    const next = [...picked]
    ;[next[i], next[i + by]] = [next[i + by]!, next[i]!]
    setPicked(next)
  }

  async function save() {
    const bad = picked.findIndex((p) => !positiveMarks(p.marks))
    if (bad >= 0) return setProblem(`Question ${bad + 1} needs marks above zero.`)
    setProblem(null)
    setSaving(true)
    try {
      await api(`/lecturer/exams/${examId}/questions`, { method: "PUT", body: { questions: picked.map((p) => ({ questionId: p.questionId, marks: p.marks.trim() })) } })
      setSaving(false)
      onSaved()
    } catch (e) {
      setProblem(said(e))
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-4 text-sm">
      <section aria-label="In the exam" className="flex flex-col gap-2">
        <h3 className="font-medium">
          In the exam: {picked.length} · {picked.reduce((sum, p) => sum + (positiveMarks(p.marks) ? Math.round(Number(p.marks) * 100) : 0), 0) / 100} marks
        </h3>
        {picked.map((p, i) => (
          <div key={p.questionId} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
            <span className="min-w-0 flex-1 break-words">
              {i + 1}. {p.body}
            </span>
            <Input className="w-20" inputMode="decimal" aria-label={`Marks for question ${i + 1}`} value={p.marks} onChange={(e) => setPicked(picked.map((x) => (x.questionId === p.questionId ? { ...x, marks: e.target.value } : x)))} />
            <Button size="sm" variant="ghost" disabled={i === 0} aria-label={`Move question ${i + 1} up`} onClick={() => move(i, -1)}>
              Up
            </Button>
            <Button size="sm" variant="ghost" disabled={i === picked.length - 1} aria-label={`Move question ${i + 1} down`} onClick={() => move(i, 1)}>
              Down
            </Button>
            <Button size="sm" variant="ghost" aria-label={`Take out question ${i + 1}`} onClick={() => setPicked(picked.filter((x) => x.questionId !== p.questionId))}>
              Take out
            </Button>
          </div>
        ))}
      </section>
      <section aria-label="From your question bank" className="flex flex-col gap-2">
        <h3 className="font-medium">From your question bank</h3>
        <Input aria-label="Search your questions" placeholder="Search" maxLength={100} value={q} onChange={(e) => setQ(e.target.value)} />
        {!rest ? <LoadState error={bank.error} onRetry={bank.reload} /> : null}
        {rest?.length === 0 ? <Empty text="No other question to add. Write more in the Question Bank." /> : null}
        {rest?.map((row) => (
          <div key={row.id} className="flex items-center justify-between gap-2 rounded-md border p-2">
            <span className="min-w-0 break-words">{row.body}</span>
            <Button size="sm" variant="outline" aria-label={`Add ${row.body}`} onClick={() => setPicked([...picked, { questionId: row.id, body: row.body, marks: marksText(row.defaultMarks) }])}>
              Add
            </Button>
          </div>
        ))}
        {bank.data && bank.data.total > bank.data.questions.length ? <p className="text-muted-foreground">Search to find older questions.</p> : null}
      </section>
      {problem ? (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      ) : null}
      <DialogFooter>
        <Button variant="outline" disabled={saving} onClick={onClose}>
          Cancel
        </Button>
        <Button disabled={saving} onClick={() => void save()}>
          {saving ? "Saving…" : "Save questions"}
        </Button>
      </DialogFooter>
    </div>
  )
}
