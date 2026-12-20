/** The roster sheet's drafts and the create-session form, as plain functions so the rules are tested without a browser. */
import type { AttendanceStatus, AttendedVia, CreateSessionInput, DeliveryMode, DraftMark, MarkEntry, OptionCourse, RosterStudent } from "./types"

export const NOTE_MAX = 300
export const TOPIC_MAX = 200

/** The sheet starts from what the server holds: a student's saved status, via and note. */
export function draftsFromRoster(students: RosterStudent[]): Record<string, DraftMark> {
  const out: Record<string, DraftMark> = {}
  for (const s of students) out[s.studentId] = { status: s.status, attendedVia: s.attendedVia ?? "", note: s.note ?? "" }
  return out
}

/** `via` applies only to someone who attended: present or late. */
export const attended = (status: AttendanceStatus | null) => status === "present" || status === "late"

const same = (draft: DraftMark, s: RosterStudent) =>
  draft.status === s.status && (attended(draft.status) ? draft.attendedVia : "") === (attended(s.status) ? (s.attendedVia ?? "") : "") && draft.note.trim() === (s.note ?? "").trim()

/** Only the students whose draft differs from what is saved; a draft with no status is not a mark (a marked status cannot be cleared). */
export function changedEntries(students: RosterStudent[], drafts: Record<string, DraftMark>, mode: DeliveryMode): MarkEntry[] {
  const out: MarkEntry[] = []
  for (const s of students) {
    const d = drafts[s.studentId]
    if (!d || d.status === null || same(d, s)) continue
    const entry: MarkEntry = { studentId: s.studentId, status: d.status }
    // The via is sent for a hybrid session only; for the other modes the server settles it from the mode.
    if (mode === "hybrid" && attended(d.status) && d.attendedVia !== "") entry.attendedVia = d.attendedVia as AttendedVia
    const note = d.note.trim()
    if (note !== "") entry.note = note
    out.push(entry)
  }
  return out
}

/** The first problem in the drafts Save would send that stops it, or null. A row Save leaves out (unmarked, or unchanged) cannot block it. */
export function draftProblem(students: RosterStudent[], drafts: Record<string, DraftMark>): string | null {
  for (const s of students) {
    const d = drafts[s.studentId]
    if (d && d.status !== null && !same(d, s) && d.note.length > NOTE_MAX) return `The note for ${s.name} is longer than ${NOTE_MAX} characters.`
  }
  return null
}

/**
 * Why "Mark rest absent" cannot be used now, or null. Unsaved marks must be saved first (the count the person confirms, and what the server does, are about
 * saved marks), and nothing may be in flight: a save, a scan, or the roster read that follows them.
 */
export function restAbsentBlock(input: { unsaved: number; unmarked: number; busy: boolean }): string | null {
  if (input.busy) return "Wait for the roster to finish updating."
  if (input.unsaved > 0) return "Save or discard the changes you have made first."
  if (input.unmarked === 0) return "Everyone is already marked."
  return null
}

export const unmarkedCount = (students: RosterStudent[]) => students.filter((s) => s.status === null).length

/** "3 present, 1 late" from the roster's saved statuses, in a fixed order; empty parts are left out. */
export function tallyText(students: RosterStudent[]): string {
  const n: Record<AttendanceStatus, number> = { present: 0, late: 0, absent: 0, excused: 0 }
  for (const s of students) if (s.status) n[s.status] += 1
  const parts = (["present", "late", "absent", "excused"] as const).filter((k) => n[k] > 0).map((k) => `${n[k]} ${k}`)
  return parts.length ? parts.join(", ") : "Nothing marked yet"
}

// ---------------------------------------------------------------- create session

export interface CreateForm {
  courseId: string
  sessionDate: string
  startsAt: string
  endsAt: string
  intakeId: string
  topic: string
  deliveryMode: DeliveryMode | ""
  meetingProvider: "" | "zoom" | "teams" | "other"
  meetingUrl: string
}

export const emptyCreateForm = (today: string | null): CreateForm => ({
  courseId: "",
  sessionDate: today ?? "",
  startsAt: "",
  endsAt: "",
  intakeId: "",
  topic: "",
  deliveryMode: "",
  meetingProvider: "",
  meetingUrl: "",
})

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

const realDay = (d: string) => {
  if (!DAY.test(d)) return false
  const [y, m, dd] = d.split("-").map(Number) as [number, number, number]
  const t = new Date(Date.UTC(y, m - 1, dd))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === dd
}

/** The mode a session will have: the one chosen, else the course's own. */
export const effectiveMode = (form: Pick<CreateForm, "deliveryMode">, course: OptionCourse | undefined): DeliveryMode =>
  form.deliveryMode !== "" ? form.deliveryMode : (course?.deliveryMode ?? "physical")

/** An in-person session has no meeting: whenever the session will be physical (chosen, or the course's own), the provider and link are cleared. Online and hybrid keep them. */
export function normalizeMeeting(form: CreateForm, course: OptionCourse | undefined): CreateForm {
  if (effectiveMode(form, course) !== "physical") return form
  if (form.meetingProvider === "" && form.meetingUrl === "") return form
  return { ...form, meetingProvider: "", meetingUrl: "" }
}

/** Field by field problems of the form; an empty object means it can be sent. */
export function createProblems(form: CreateForm, course: OptionCourse | undefined): Partial<Record<keyof CreateForm, string>> {
  const p: Partial<Record<keyof CreateForm, string>> = {}
  if (!course) p.courseId = "Choose a course."
  if (!realDay(form.sessionDate)) p.sessionDate = "Choose a real day."
  if (!TIME.test(form.startsAt)) p.startsAt = "Use a time like 09:00."
  if (!TIME.test(form.endsAt)) p.endsAt = "Use a time like 11:00."
  if (!p.startsAt && !p.endsAt && form.endsAt <= form.startsAt) p.endsAt = "The session must end after it starts."
  if (form.topic.trim().length > TOPIC_MAX) p.topic = `The topic is longer than ${TOPIC_MAX} characters.`
  const mode = effectiveMode(form, course)
  if (mode === "physical" && (form.meetingProvider !== "" || form.meetingUrl.trim() !== "")) p.meetingProvider = "An in-person session has no meeting link."
  if (form.meetingUrl.trim() !== "") {
    if (form.meetingProvider === "") p.meetingProvider = "Choose the meeting provider."
    try {
      const u = new URL(form.meetingUrl.trim())
      if (u.protocol !== "https:" && u.protocol !== "http:") p.meetingUrl = "Use a web address like https://…"
    } catch {
      p.meetingUrl = "Use a web address like https://…"
    }
  }
  return p
}

/** The body of `POST /admin/attendance/sessions`; empty optional parts are left out. Call only when `createProblems` is empty. */
export function createBody(form: CreateForm, course: OptionCourse): CreateSessionInput {
  const body: CreateSessionInput = { courseId: course.id, sessionDate: form.sessionDate, startsAt: form.startsAt, endsAt: form.endsAt }
  if (form.intakeId !== "") body.intakeId = form.intakeId
  const topic = form.topic.trim()
  if (topic !== "") body.topic = topic
  if (form.deliveryMode !== "") body.deliveryMode = form.deliveryMode
  if (effectiveMode(form, course) !== "physical" && form.meetingProvider !== "") {
    body.meeting = { provider: form.meetingProvider, ...(form.meetingUrl.trim() !== "" ? { url: form.meetingUrl.trim() } : {}) }
  }
  return body
}

/** The courses the picker offers: only those a session can be created for. */
export const creatableCourses = (courses: OptionCourse[] | undefined) => (courses ?? []).filter((c) => c.creatable)

// ---------------------------------------------------------------- roster refresh

const untouched = (draft: DraftMark | undefined, s: RosterStudent | undefined) => (draft && s ? same(draft, s) : true)

/**
 * The drafts after the roster was read again (a QR scan or a save changed it): a row the person has not touched takes the new saved value, a row they
 * have touched keeps their draft, a student who left the roster is dropped and one who joined starts from what is saved.
 */
export function mergeDrafts(
  before: RosterStudent[],
  after: RosterStudent[],
  drafts: Record<string, DraftMark>,
  /** The drafts as they were when the last save was sent (and accepted). A row still equal to what was sent has not been edited since, so it takes what the server now holds, which may differ from what was sent (a note trimmed, a via settled by the mode). */
  submitted?: Record<string, DraftMark>
): Record<string, DraftMark> {
  const old = new Map(before.map((s) => [s.studentId, s]))
  const out: Record<string, DraftMark> = {}
  for (const s of after) {
    const d = drafts[s.studentId]
    const sent = submitted?.[s.studentId]
    const keep = d && !untouched(d, old.get(s.studentId)) && !(sent && sameDraft(d, sent))
    out[s.studentId] = keep ? d : { status: s.status, attendedVia: s.attendedVia ?? "", note: s.note ?? "" }
  }
  return out
}

export const sameDraft = (a: DraftMark, b: DraftMark) => a.status === b.status && a.attendedVia === b.attendedVia && a.note === b.note

/** The drafts of the rows a save sent, as they were at that moment. */
export function submittedDrafts(entries: MarkEntry[], drafts: Record<string, DraftMark>): Record<string, DraftMark> {
  const out: Record<string, DraftMark> = {}
  for (const e of entries) {
    const d = drafts[e.studentId]
    if (d) out[e.studentId] = d
  }
  return out
}

/** Whether any draft differs from what is saved: there is something to lose by reloading. */
export const isDirty = (students: RosterStudent[], drafts: Record<string, DraftMark>) =>
  students.some((s) => {
    const d = drafts[s.studentId]
    return d !== undefined && !same(d, s) && !(d.status === null)
  })
