/**
 * What the create-exam dialog, the question picker and the publish and close steps check before asking the server, as plain functions. The server
 * checks everything again and stays the authority.
 */
import { isValidTimeZone } from "@/hooks/organization/organization-day"
import type { BankQuestion, CreateExamInput, AttemptScoring, ExamMode, ResultsVisibility, SetQuestionsInput } from "./types"

export const TITLE_MAX = 200
export const MAX_COURSES = 20
export const MAX_QUESTIONS = 500
export const MAX_TIME_LIMIT = 1440
export const MAX_ATTEMPTS = 20

export type ExamDraft = {
  lecturerId: string
  title: string
  mode: ExamMode
  courseIds: string[]
  examDate: string
  maxMarks: string
  weight: string
  opensDay: string
  opensTime: string
  closesDay: string
  closesTime: string
  timeLimit: string
  maxAttempts: string
  attemptScoring: AttemptScoring
  shuffleQuestions: boolean
  lockAnswers: boolean
  resultsVisibility: ResultsVisibility
}

export type ExamErrors = Partial<Record<"lecturerId" | "title" | "courseIds" | "examDate" | "maxMarks" | "weight" | "opens" | "closes" | "timeLimit" | "maxAttempts", string>>

export const emptyExamDraft = (): ExamDraft => ({
  lecturerId: "",
  title: "",
  mode: "online_mcq",
  courseIds: [],
  examDate: "",
  maxMarks: "",
  weight: "",
  opensDay: "",
  opensTime: "",
  closesDay: "",
  closesTime: "",
  timeLimit: "",
  maxAttempts: "1",
  attemptScoring: "best",
  shuffleQuestions: false,
  lockAnswers: false,
  resultsVisibility: "after_release",
})

const DAY = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const MARKS = /^\d{1,6}(\.\d{1,2})?$/

function realDay(d: string) {
  if (!DAY.test(d)) return false
  const [y, m, dd] = d.split("-").map(Number) as [number, number, number]
  const t = new Date(Date.UTC(y, m - 1, dd))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === dd
}

/** The zone's offset from UTC at an instant, in whole minutes. */
function offsetMinutes(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs))
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value)
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"))
  return Math.round((wall - Math.floor(utcMs / 1000) * 1000) / 60000)
}

/**
 * The instant a wall-clock day and time is in the organization's zone, as ISO text, or null when the day or time is not real, the zone is unknown,
 * or the zone has no such time that day (clocks going forward).
 */
export function instantInZone(day: string, time: string, timeZone: string): string | null {
  if (!realDay(day) || !TIME.test(time) || !isValidTimeZone(timeZone)) return null
  const [y, m, d] = day.split("-").map(Number) as [number, number, number]
  const [h, mi] = time.split(":").map(Number) as [number, number]
  const wall = Date.UTC(y, m - 1, d, h, mi)
  let guess = wall
  for (let i = 0; i < 3; i++) guess = wall - offsetMinutes(guess, timeZone) * 60000
  // The time must read back the same in the zone; a time that falls in a skipped hour does not.
  return offsetMinutes(guess, timeZone) * 60000 + guess === wall ? new Date(guess).toISOString() : null
}

const wholeNumber = (text: string, min: number, max: number) => {
  const t = text.trim()
  if (!/^\d{1,6}$/.test(t)) return null
  const n = Number(t)
  return n >= min && n <= max ? n : null
}

const positiveMarks = (text: string) => MARKS.test(text.trim()) && Number(text) > 0

/** The request body for a draft, or what is wrong with each field. `timeZone` is the organization's. */
export function validateExam(draft: ExamDraft, timeZone: string | null): { body: CreateExamInput; errors: null } | { body: null; errors: ExamErrors } {
  const errors: ExamErrors = {}
  const title = draft.title.trim()
  if (draft.lecturerId === "") errors.lecturerId = "Choose the lecturer the exam belongs to."
  if (title.length < 1) errors.title = "Give the exam a title."
  else if (title.length > TITLE_MAX) errors.title = `Keep the title within ${TITLE_MAX} characters.`
  if (draft.courseIds.length === 0) errors.courseIds = "Attach the exam to at least one course."
  else if (draft.courseIds.length > MAX_COURSES) errors.courseIds = `An exam can be attached to at most ${MAX_COURSES} courses.`
  if (draft.weight.trim() !== "" && !positiveMarks(draft.weight)) errors.weight = "Enter the weight as a positive number with at most two decimals."

  let opensAt: string | null = null
  let closesAt: string | null = null
  let timeLimit: number | null = null
  let attempts: number | null = null
  if (draft.mode === "online_mcq") {
    if (timeZone === null) errors.opens = "The organization's time zone is not known yet. Try again in a moment."
    else {
      opensAt = instantInZone(draft.opensDay, draft.opensTime, timeZone)
      closesAt = instantInZone(draft.closesDay, draft.closesTime, timeZone)
      if (opensAt === null) errors.opens = "Enter a day and a time the exam opens."
      if (closesAt === null) errors.closes = "Enter a day and a time the exam closes."
      if (opensAt && closesAt && closesAt <= opensAt) errors.closes = "The exam must close after it opens."
    }
    attempts = wholeNumber(draft.maxAttempts, 1, MAX_ATTEMPTS)
    if (attempts === null) errors.maxAttempts = `Enter a whole number of attempts from 1 to ${MAX_ATTEMPTS}.`
    if (draft.timeLimit.trim() !== "") {
      timeLimit = wholeNumber(draft.timeLimit, 1, MAX_TIME_LIMIT)
      if (timeLimit === null) errors.timeLimit = `Enter whole minutes from 1 to ${MAX_TIME_LIMIT}, or leave it empty for no limit.`
    }
  } else {
    if (!realDay(draft.examDate)) errors.examDate = "Enter the day the paper is sat."
    if (!positiveMarks(draft.maxMarks)) errors.maxMarks = "Enter the total marks as a positive number with at most two decimals."
  }

  if (Object.keys(errors).length > 0) return { body: null, errors }
  const body: CreateExamInput = { lecturerId: draft.lecturerId, title, mode: draft.mode, courseIds: [...new Set(draft.courseIds)] }
  if (draft.weight.trim() !== "") body.weight = draft.weight.trim()
  body.resultsVisibility = draft.resultsVisibility
  if (draft.mode === "online_mcq") {
    body.opensAt = opensAt!
    body.closesAt = closesAt!
    body.maxAttempts = attempts!
    if (timeLimit !== null) body.timeLimitMinutes = timeLimit
    body.attemptScoring = draft.attemptScoring
    body.shuffleQuestions = draft.shuffleQuestions
    body.lockAnswers = draft.lockAnswers
  } else {
    body.examDate = draft.examDate
    body.maxMarks = draft.maxMarks.trim()
  }
  return { body, errors: null }
}

// ---------------------------------------------------------------- the question picker

export type PickedQuestion = { questionId: string; body: string; marks: string }

/** Adds a bank question at the end with its own default marks; one already picked stays where it is. */
export function addQuestion(picked: PickedQuestion[], q: Pick<BankQuestion, "id" | "body" | "defaultMarks">): PickedQuestion[] {
  if (picked.some((p) => p.questionId === q.id)) return picked
  return [...picked, { questionId: q.id, body: q.body, marks: q.defaultMarks }]
}

export const removeQuestion = (picked: PickedQuestion[], questionId: string) => picked.filter((p) => p.questionId !== questionId)

/** Moves a question one place up (-1) or down (1); at the ends nothing changes. */
export function moveQuestion(picked: PickedQuestion[], questionId: string, delta: -1 | 1): PickedQuestion[] {
  const i = picked.findIndex((p) => p.questionId === questionId)
  const j = i + delta
  if (i < 0 || j < 0 || j >= picked.length) return picked
  const next = [...picked]
  ;[next[i], next[j]] = [next[j]!, next[i]!]
  return next
}

export const setMarks = (picked: PickedQuestion[], questionId: string, marks: string) => picked.map((p) => (p.questionId === questionId ? { ...p, marks } : p))

/** The total of the picked marks in whole cents, ignoring a box that is not valid yet. */
export function totalCents(picked: PickedQuestion[]): number {
  let total = 0
  for (const p of picked) if (positiveMarks(p.marks)) total += Math.round(Number(p.marks.trim()) * 100)
  return total
}

export const totalText = (picked: PickedQuestion[]) => {
  const c = totalCents(picked)
  return `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`
}

/** What stops the list being saved, or null. */
export function pickedProblem(picked: PickedQuestion[]): string | null {
  if (picked.length > MAX_QUESTIONS) return `An exam can have at most ${MAX_QUESTIONS} questions.`
  const bad = picked.findIndex((p) => !positiveMarks(p.marks))
  if (bad >= 0) return `Question ${bad + 1} needs marks above zero, with at most two decimals.`
  return null
}

export const questionsBody = (picked: PickedQuestion[]): SetQuestionsInput => ({ questions: picked.map((p) => ({ questionId: p.questionId, marks: p.marks.trim() })) })

/** Whether the saved list differs from the one on screen, so Save can wait until something changed. */
export function pickedChanged(saved: { questionId: string; marks: string }[], picked: PickedQuestion[]): boolean {
  if (saved.length !== picked.length) return true
  return saved.some((s, i) => s.questionId !== picked[i]!.questionId || Number(s.marks) !== Number(picked[i]!.marks))
}
