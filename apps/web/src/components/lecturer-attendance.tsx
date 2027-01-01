"use client"

import { useState, type FormEvent } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { Empty, selectClass } from "@/components/school/shared"
import { api, ApiError } from "@/lib/api-client"
import { longDay, modeText, monthText } from "@/lib/school"
import type { AddableCourse, Classes, Mark, Register, TaughtClass } from "@/lib/teaching"
import { useLoad } from "@/lib/use-load"

const problem = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong. Try again.")

export function LecturerAttendance() {
  return (
    <LecturerPage title="Attendance" description="Add or cancel a class for your course, and mark who came.">
      <ClassList />
    </LecturerPage>
  )
}

function ClassList() {
  const [month, setMonth] = useState<string | null>(null)
  const [courseId, setCourseId] = useState("")
  const [adding, setAdding] = useState(false)
  const query = new URLSearchParams({ ...(month ? { month } : {}), ...(courseId ? { courseId } : {}) }).toString()
  const { data, error, reload } = useLoad<Classes>(`/lecturer/teaching/classes${query ? `?${query}` : ""}`)
  // The open register stays open while the list behind it reloads.
  const [open, setOpen] = useState<string | null>(null)
  const [shown, setShown] = useState<Classes | null>(null)
  if (data && data !== shown) setShown(data)
  const list = data ?? (error ? null : shown)
  if (!list) return <LoadState error={error} onRetry={reload} />
  const addable = list.courses.filter((c) => c.canAdd)

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{monthText(list.month)}</h2>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => setMonth(list.previous)}>
            Previous month
          </Button>
          <Button variant="outline" size="sm" onClick={() => setMonth(null)} disabled={list.today.startsWith(list.month)}>
            This month
          </Button>
          <Button variant="outline" size="sm" onClick={() => setMonth(list.next)}>
            Next month
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <select aria-label="Course" className={selectClass} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          <option value="">All my courses</option>
          {list.courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {addable.length ? (
          <Button size="sm" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? "Close" : "Add a class"}
          </Button>
        ) : null}
      </div>
      {adding ? (
        <AddClass
          courses={addable}
          today={list.today}
          onAdded={(date, id) => {
            setAdding(false)
            setCourseId("")
            setMonth(date.slice(0, 7))
            setOpen(date <= list.today ? id : null)
            reload()
          }}
        />
      ) : null}
      {list.classes.length === 0 ? <Empty text="No classes added for this month." /> : null}
      {list.classes.map((c) => (
        <ClassCard key={c.id} row={c} today={list.today} open={open === c.id} onToggle={() => setOpen(open === c.id ? null : c.id)} onChanged={reload} />
      ))}
    </div>
  )
}

/** The office's weekly time for that course and day, offered as a starting point. */
const usualTime = (course: AddableCourse, date: string, intakeId: string) => {
  const weekday = ((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7) + 1
  return course.times.find((t) => t.weekday === weekday && (!t.intakeId || !intakeId || t.intakeId === intakeId))
}

/** The server refuses anything older; this only keeps the date picker to what it will accept. */
const daysBefore = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

function AddClass({ courses, today, onAdded }: { courses: AddableCourse[]; today: string; onAdded: (date: string, id: string) => void }) {
  const [courseId, setCourseId] = useState(courses[0]!.id)
  const course = courses.find((c) => c.id === courseId) ?? courses[0]!
  const [date, setDate] = useState(today)
  const [intakeId, setIntakeId] = useState("")
  const usual = date ? usualTime(course, date, intakeId) : undefined
  const [start, setStart] = useState<string | null>(null)
  const [end, setEnd] = useState<string | null>(null)
  const startsAt = start ?? usual?.startsAt ?? ""
  const endsAt = end ?? usual?.endsAt ?? ""
  const [mode, setMode] = useState<string | null>(null)
  const delivery = mode ?? course.deliveryMode
  const [topic, setTopic] = useState("")
  const [link, setLink] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const made = await api<{ id: string }>("/lecturer/teaching/classes", {
        method: "POST",
        body: {
          courseId: course.id,
          sessionDate: date,
          startsAt,
          endsAt,
          intakeId: intakeId || null,
          deliveryMode: delivery,
          ...(topic.trim() ? { topic: topic.trim() } : {}),
          ...(delivery !== "physical" && link.trim() ? { meetingUrl: link.trim() } : {}),
        },
      })
      onAdded(date, made.id)
    } catch (err) {
      setError(problem(err))
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-lg border p-4 sm:grid-cols-2">
      <Field id="class-course" label="For course">
        <select
          id="class-course"
          className={selectClass}
          value={course.id}
          onChange={(e) => {
            setCourseId(e.target.value)
            setIntakeId("")
            setMode(null)
          }}
        >
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </Field>
      {course.intakes.length ? (
        <Field id="class-intake" label="Intake">
          <select id="class-intake" className={selectClass} value={intakeId} onChange={(e) => setIntakeId(e.target.value)}>
            <option value="">Everyone in the course</option>
            {course.intakes.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <Field id="class-date" label="Date">
        <Input id="class-date" type="date" required min={daysBefore(today, 7)} value={date} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field id="class-mode" label="How it is held">
        <select id="class-mode" className={selectClass} value={delivery} onChange={(e) => setMode(e.target.value)}>
          {["physical", "online", "hybrid"].map((m) => (
            <option key={m} value={m}>
              {modeText(m)}
            </option>
          ))}
        </select>
      </Field>
      <Field id="class-start" label="Starts">
        <Input id="class-start" type="time" required value={startsAt} onChange={(e) => setStart(e.target.value)} />
      </Field>
      <Field id="class-end" label="Ends">
        <Input id="class-end" type="time" required value={endsAt} onChange={(e) => setEnd(e.target.value)} />
      </Field>
      <Field id="class-topic" label="Topic (optional)">
        <Input id="class-topic" maxLength={200} value={topic} onChange={(e) => setTopic(e.target.value)} />
      </Field>
      {delivery !== "physical" ? (
        <Field id="class-link" label="Online link (optional)">
          <Input id="class-link" type="url" maxLength={500} placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} />
        </Field>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive sm:col-span-2">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="self-start sm:col-span-2 sm:justify-self-start" disabled={busy}>
        {busy ? "Adding…" : "Add class"}
      </Button>
    </form>
  )
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  )
}

function ClassCard({ row, today, open, onToggle, onChanged }: { row: TaughtClass; today: string; open: boolean; onToggle: () => void; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const future = row.date > today

  async function cancel() {
    setBusy(true)
    setError(null)
    try {
      await api(`/lecturer/teaching/classes/${row.id}/cancel`, { method: "POST" })
      setConfirming(false)
      onChanged()
    } catch (e) {
      setError(problem(e))
    }
    setBusy(false)
  }

  return (
    <section className="rounded-lg border" aria-label={`${row.courseName}, ${longDay(row.date)}, ${row.startsAt}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 p-4">
        <div className="min-w-0">
          <h3 className="font-semibold">
            {row.courseName}
            {row.intakeName ? <span className="font-normal text-muted-foreground"> · {row.intakeName}</span> : null}
          </h3>
          <p className="text-sm">
            {longDay(row.date)} <span className="tabular-nums">{row.startsAt}–{row.endsAt}</span>
          </p>
          <p className="text-sm text-muted-foreground">{[modeText(row.deliveryMode), row.topic].filter(Boolean).join(" · ")}</p>
          {row.cancelled ? null : (
            <p className="text-sm text-muted-foreground">
              {!row.hasMarks ? `${row.students} students, not marked` : `${row.attended} of ${row.students} came${row.unmarked ? `, ${row.unmarked} not marked` : ""}`}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {row.cancelled ? <Badge variant="destructive">Cancelled</Badge> : null}
          {!row.cancelled && !future ? (
            <Button size="sm" variant="outline" aria-expanded={open} onClick={onToggle}>
              {open ? "Close register" : "Take attendance"}
            </Button>
          ) : null}
          {!row.cancelled && !row.hasMarks && !confirming ? (
            <Button size="sm" variant="outline" onClick={() => setConfirming(true)}>
              Cancel class
            </Button>
          ) : null}
        </div>
      </div>
      {confirming && !row.hasMarks ? (
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 text-sm">
          <p className="mr-auto">Cancel this class? Students will see it as cancelled. This cannot be undone.</p>
          <Button size="sm" variant="destructive" disabled={busy} onClick={cancel}>
            Yes, cancel it
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(false)}>
            Keep it
          </Button>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="border-t px-4 py-3 text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {open && !row.cancelled ? <RegisterView sessionId={row.id} onSaved={onChanged} /> : null}
    </section>
  )
}

function RegisterView({ sessionId, onSaved }: { sessionId: string; onSaved: () => void }) {
  const path = `/lecturer/teaching/classes/${sessionId}`
  const { data, error, reload } = useLoad<Register>(`${path}/register`)
  if (!data)
    return (
      <div className="border-t p-4">
        <LoadState error={error} onRetry={reload} />
      </div>
    )
  if (data.students.length === 0) return <p className="border-t p-4 text-sm text-muted-foreground">No students are on the register for this class.</p>
  return <Marks data={data} path={path} onSaved={() => (reload(), onSaved())} />
}

type Choice = { status?: Mark; via?: "physical" | "online" }

function Marks({ data, path, onSaved }: { data: Register; path: string; onSaved: () => void }) {
  const [draft, setDraft] = useState<Record<string, Choice>>({})
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const hybrid = data.deliveryMode === "hybrid"

  const rows = data.students.map((s) => {
    const status = draft[s.studentId]?.status ?? s.status ?? ""
    const came = status === "present" || status === "late"
    const via = draft[s.studentId]?.via ?? s.attendedVia ?? (s.usualMode === "online" || s.usualMode === "physical" ? s.usualMode : "")
    // Only what was changed is sent, so a mark made elsewhere meanwhile is not written over.
    const changed = status !== "" && (status !== s.status || (hybrid && came && via !== s.attendedVia))
    return { ...s, mark: status, came, via, changed }
  })
  const changed = rows.filter((r) => r.changed)
  const unmarked = rows.filter((r) => !r.status).length
  const set = (id: string, choice: Choice) => {
    setMessage(null)
    setDraft((d) => ({ ...d, [id]: { ...d[id], ...choice } }))
  }

  async function send(url: string, body: unknown, done: string) {
    setBusy(true)
    setMessage(null)
    try {
      await api(url, { method: "POST", body })
      setDraft({})
      setMessage({ ok: true, text: done })
      onSaved()
    } catch (e) {
      setMessage({ ok: false, text: problem(e) })
    }
    setBusy(false)
  }

  function save() {
    if (hybrid && changed.some((r) => r.came && !r.via)) return setMessage({ ok: false, text: "Say whether each student who came was in class or online." })
    send(
      `${path}/mark`,
      {
        entries: changed.map((r) => ({
          studentId: r.studentId,
          status: r.mark,
          ...(hybrid && r.came && r.via ? { attendedVia: r.via } : {}),
          ...(r.note ? { note: r.note } : {}),
        })),
      },
      "Attendance saved."
    )
  }

  return (
    <div className="border-t">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p className="text-sm text-muted-foreground">Parents are told when a student is marked absent.</p>
        <Button size="sm" variant="outline" onClick={() => rows.forEach((r) => !r.mark && set(r.studentId, { status: "present" }))} disabled={busy || rows.every((r) => r.mark)}>
          Fill blanks with Present
        </Button>
      </div>
      <ul className="divide-y border-t">
        {rows.map((r) => (
          <li key={r.studentId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
            <span className="min-w-0">
              {r.name} <span className="text-muted-foreground">{r.studentNo}</span>
              {r.note ? <span className="block text-muted-foreground">{r.note}</span> : null}
            </span>
            <span className="flex gap-2">
              {hybrid && r.came ? (
                <select aria-label={`Where ${r.name} attended`} className={selectClass} value={r.via} disabled={busy} onChange={(e) => set(r.studentId, { via: e.target.value as "physical" | "online" })}>
                  <option value="" disabled>
                    Where?
                  </option>
                  <option value="physical">In class</option>
                  <option value="online">Online</option>
                </select>
              ) : null}
              <select aria-label={`Attendance of ${r.name}`} className={selectClass} value={r.mark} disabled={busy} onChange={(e) => set(r.studentId, { status: e.target.value as Mark })}>
                <option value="" disabled>
                  Not marked
                </option>
                <option value="present">Present</option>
                <option value="late">Late</option>
                <option value="absent">Absent</option>
                <option value="excused">Excused</option>
              </select>
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3">
        <Button size="sm" disabled={busy || changed.length === 0} onClick={save}>
          {busy ? "Saving…" : "Save attendance"}
        </Button>
        {unmarked > 0 && changed.length === 0 ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => send(`${path}/mark-remaining-absent`, undefined, "Attendance saved.")}>
            Mark the other {unmarked} absent
          </Button>
        ) : null}
        {message ? (
          <p role={message.ok ? "status" : "alert"} className={message.ok ? "text-sm" : "text-sm text-destructive"}>
            {message.text}
          </p>
        ) : null}
      </div>
    </div>
  )
}
