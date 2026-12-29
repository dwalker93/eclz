import { blockedText } from "@/lib/school"

export type ExamState = "upcoming" | "open" | "in_progress" | "past"
export type ExamRow = {
  id: string
  title: string
  mode: "online_mcq" | "paper"
  courses: string[]
  state: ExamState
  examDate: string | null
  opensAt: string | null
  closesAt: string | null
  timeLimitMinutes: number | null
  lockAnswers: boolean
  questionCount: number | null
  maxMarks: string | null
  maxAttempts: number | null
  attemptsUsed: number
  blocked: string | null
  result: { marks: string; grade: string | null; remarks: string | null; provisional: boolean } | null
}
export type ExamList = { now: string; timeZone: string; exams: ExamRow[] }

export type Paper = {
  attemptId: string
  examId: string
  title: string
  lockAnswers: boolean
  deadline: string
  questions: { examQuestionId: string; marks: string; body: string; imageFileId: string | null; options: { key: string; body: string }[]; selectedOptionKey: string | null }[]
}

export const EXAM_TABS = [
  { id: "coming", label: "Upcoming and open", empty: "No exams are open or coming up." },
  { id: "running", label: "In progress", empty: "No exam is being taken." },
  { id: "past", label: "Past", empty: "No past exams." },
  { id: "results", label: "Results", empty: "No results have been released." },
] as const
export type ExamTab = (typeof EXAM_TABS)[number]["id"]

export function inTab(e: ExamRow, tab: ExamTab): boolean {
  if (tab === "coming") return e.state === "open" || e.state === "upcoming"
  if (tab === "running") return e.state === "in_progress"
  if (tab === "past") return e.state === "past"
  return e.result !== null
}

/** "12.00" reads as "12", "7.50" as "7.5". */
export const marksText = (v: string) => String(Number(v))

export const whenText = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso))

export function blockedExamText(reason: string | null): string | null {
  if (reason === null) return null
  return blockedText(reason) ?? "You cannot take this exam. Please contact the office."
}

/** Time left as m:ss, or h:mm:ss. Never below zero. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const two = (n: number) => String(n).padStart(2, "0")
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}
