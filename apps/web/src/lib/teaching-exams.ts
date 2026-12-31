import { api, ApiError } from "@/lib/api-client"

export type ExamStatus = "draft" | "published" | "closed"
export type TeacherExam = {
  id: string
  title: string
  mode: "online_mcq" | "paper"
  status: ExamStatus
  examDate: string | null
  maxMarks: string | null
  opensAt: string | null
  closesAt: string | null
  courses: { id: string; name: string }[]
  questionCount: number
}
export type TeacherExams = { exams: TeacherExam[]; total: number; timeZone: string }
export type ExamDetail = { questions: { questionId: string; marks: string; body: string }[] }

export type BankRow = { id: string; body: string; imageFileId: string | null; defaultMarks: string; optionCount: number; usedInExams: number }
export type Bank = { questions: BankRow[]; total: number; uploadsOn: boolean }
export type BankQuestion = {
  question: { id: string; body: string; imageFileId: string | null; explanation: string | null; defaultMarks: string; options: { key: string; body: string; isCorrect: boolean }[] }
}

export type RosterRow = {
  studentId: string
  studentNo: string
  name: string
  courseName: string
  marks: string | null
  grade: string | null
  remarks: string | null
  state: "released" | "unreleased" | "not_entered"
  attempts: number
}
export type Roster = {
  exam: { id: string; title: string; mode: "online_mcq" | "paper"; status: ExamStatus; maxMarks: string | null }
  rows: RosterRow[]
  total: number
  summary: { students: number; entered: number; notEntered: number; released: number; average: string | null; highest: string | null }
}
export type StudentResult = {
  attempts: { id: string; attemptNo: number; status: string; score: string | null; counted: boolean }[]
  answers: { position: number; marks: string; body: string; options: { key: string; body: string; isCorrect: boolean }[]; selected: string | null; isCorrect: boolean | null; awarded: string | null }[]
}

export const statusText: Record<ExamStatus, string> = { draft: "Draft", published: "Published", closed: "Closed" }
export const modeText = { online_mcq: "Online", paper: "Paper" } as const

const MARKS = /^\d{1,6}(\.\d{1,2})?$/
export const positiveMarks = (v: string) => MARKS.test(v.trim()) && Number(v) > 0

export type MarkDraft = { marks: string; grade: string; remarks: string }
export const draftOf = (r: RosterRow): MarkDraft => ({ marks: r.marks === null ? "" : String(Number(r.marks)), grade: r.grade ?? "", remarks: r.remarks ?? "" })

/** The rows to send: only the changed ones, and never a blank mark (which would read as zero). Or what is wrong. */
export function markEntries(rows: RosterRow[], drafts: Record<string, MarkDraft>, maxMarks: string) {
  const entries: { studentId: string; marks: string; grade?: string; remarks?: string }[] = []
  for (const r of rows) {
    const d = drafts[r.studentId]
    if (!d || r.state === "released") continue
    const before = draftOf(r)
    if (d.marks.trim() === before.marks && d.grade.trim() === before.grade && d.remarks.trim() === before.remarks) continue
    const marks = d.marks.trim()
    if (marks === "") return { entries: null, problem: `Enter marks for ${r.name}, or undo the change.` }
    if (!MARKS.test(marks) || Number(marks) > Number(maxMarks)) return { entries: null, problem: `Marks for ${r.name} must be from 0 to ${Number(maxMarks)}, with at most two decimals.` }
    entries.push({ studentId: r.studentId, marks, ...(d.grade.trim() ? { grade: d.grade.trim() } : {}), ...(d.remarks.trim() ? { remarks: d.remarks.trim() } : {}) })
  }
  return { entries, problem: null }
}

/** The zone's offset from UTC at an instant, in whole minutes. */
function offsetMinutes(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(utcMs))
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"))
  return Math.round((wall - Math.floor(utcMs / 1000) * 1000) / 60000)
}

/** A `datetime-local` value read as the organization's clock, not the device's. Null when it is not a real time there. */
export function instantInZone(local: string, timeZone: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (!m) return null
  const [y, mo, d, h, mi] = m.slice(1).map(Number) as [number, number, number, number, number]
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  let guess = wall
  for (let i = 0; i < 3; i++) guess = wall - offsetMinutes(guess, timeZone) * 60000
  return offsetMinutes(guess, timeZone) * 60000 + guess === wall ? new Date(guess).toISOString() : null
}

export const IMAGE_MAX = 5 * 1024 * 1024
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"]
export const IMAGE_HINT = "PNG, JPEG or WebP, up to 5 MB."

export function imageProblem(file: { type: string; size: number }): string | undefined {
  if (!IMAGE_TYPES.includes(file.type)) return `This type of file can’t be used. ${IMAGE_HINT}`
  if (file.size === 0 || file.size > IMAGE_MAX) return `The picture is empty or too large. ${IMAGE_HINT}`
  return undefined
}

/** Sends a question's picture to storage through a link the app gives, then has the app check and record it. */
export async function uploadImage(file: File): Promise<string> {
  const link = await api<{ url: string; headers: Record<string, string>; token: string }>("/lecturer/questions/uploads", { method: "POST", body: { type: file.type, size: file.size } })
  let sent: Response
  try {
    // No cookies go to storage: the link itself is the permission.
    sent = await fetch(link.url, { method: "PUT", headers: link.headers, body: file })
  } catch {
    throw new ApiError(0, "network", "The picture could not be sent. Check your connection and try again.")
  }
  if (!sent.ok) throw new ApiError(sent.status, "upload_failed", "The picture was refused. Try again.")
  return (await api<{ fileId: string }>("/lecturer/questions/uploads/complete", { method: "POST", body: { token: link.token } })).fileId
}
