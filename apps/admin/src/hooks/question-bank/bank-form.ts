/** What the question dialog checks before asking the server, as plain functions. The server checks everything again and stays the authority. */
import { fileProblem } from "@/lib/upload"
import type { BankDetail, QuestionInput } from "./types"

export const BODY_MAX = 2000
export const OPTION_MAX = 500
export const EXPLANATION_MAX = 2000
export const MIN_OPTIONS = 2
export const MAX_OPTIONS = 26

const MARKS = /^\d{1,6}(\.\d{1,2})?$/

export type OptionDraft = { body: string; isCorrect: boolean }

export type QuestionDraft = {
  lecturerId: string
  body: string
  explanation: string
  defaultMarks: string
  options: OptionDraft[]
  /** Carried through an edit unchanged, so saving does not drop the image. */
  imageFileId: string | null
  /** A picture chosen for a question that has none, sent when the form is saved. */
  image: File | null
}

export type QuestionErrors = Partial<Record<"lecturerId" | "body" | "defaultMarks" | "explanation" | "options" | "image", string>> & { optionBodies?: Record<number, string> }

export const emptyQuestionDraft = (lecturerId = ""): QuestionDraft => ({
  lecturerId,
  body: "",
  explanation: "",
  defaultMarks: "1",
  options: [
    { body: "", isCorrect: true },
    { body: "", isCorrect: false },
  ],
  imageFileId: null,
  image: null,
})

/** The dialog's starting values for an edit. */
export const draftFromDetail = (d: BankDetail): QuestionDraft => ({
  lecturerId: d.question.lecturerId,
  body: d.question.body,
  explanation: d.question.explanation ?? "",
  defaultMarks: d.question.defaultMarks,
  options: d.question.options.map((o) => ({ body: o.body, isCorrect: o.isCorrect })),
  imageFileId: d.question.imageFileId,
  image: null,
})

export const addOption = (options: OptionDraft[]): OptionDraft[] => (options.length >= MAX_OPTIONS ? options : [...options, { body: "", isCorrect: false }])

/** Removes an option; below the minimum nothing changes. Removing the right one leaves none marked, so the lecturer chooses again. */
export const removeOption = (options: OptionDraft[], index: number): OptionDraft[] =>
  options.length <= MIN_OPTIONS || index < 0 || index >= options.length ? options : options.filter((_, i) => i !== index)

/** Marks one option as the right answer and clears the others (one right answer per question). */
export const setCorrect = (options: OptionDraft[], index: number): OptionDraft[] => options.map((o, i) => ({ ...o, isCorrect: i === index }))

export const setOptionBody = (options: OptionDraft[], index: number, body: string): OptionDraft[] => options.map((o, i) => (i === index ? { ...o, body } : o))

/** Moves an option one place up (-1) or down (1); at the ends nothing changes. */
export function moveOption(options: OptionDraft[], index: number, delta: -1 | 1): OptionDraft[] {
  const j = index + delta
  if (index < 0 || index >= options.length || j < 0 || j >= options.length) return options
  const next = [...options]
  ;[next[index], next[j]] = [next[j]!, next[index]!]
  return next
}

/** Whether the draft differs from where it started, so Save can wait. */
export function draftChanged(start: QuestionDraft, now: QuestionDraft): boolean {
  if (start.image !== now.image) return true
  if (start.lecturerId !== now.lecturerId || start.body !== now.body || start.explanation !== now.explanation) return true
  if (Number(start.defaultMarks) !== Number(now.defaultMarks) || start.options.length !== now.options.length) return true
  return start.options.some((o, i) => o.body !== now.options[i]!.body || o.isCorrect !== now.options[i]!.isCorrect)
}

/**
 * The request body, or what is wrong with each field. `needLecturer` is true for staff (the lecturer must be chosen); a lecturer's own
 * session does not send one, and an edit never changes the owner.
 */
export function validateQuestion(draft: QuestionDraft, needLecturer: boolean): { body: QuestionInput; errors: null } | { body: null; errors: QuestionErrors } {
  const errors: QuestionErrors = {}
  const text = draft.body.trim()
  if (needLecturer && draft.lecturerId === "") errors.lecturerId = "Choose the lecturer the question belongs to."
  if (text.length < 1) errors.body = "Write the question."
  else if (text.length > BODY_MAX) errors.body = `Keep the question within ${BODY_MAX} characters.`
  const marks = draft.defaultMarks.trim()
  if (!MARKS.test(marks) || !(Number(marks) > 0)) errors.defaultMarks = "Enter the marks as a positive number with at most two decimals."
  if (draft.explanation.trim().length > EXPLANATION_MAX) errors.explanation = `Keep the explanation within ${EXPLANATION_MAX} characters.`

  if (draft.options.length < MIN_OPTIONS || draft.options.length > MAX_OPTIONS) errors.options = `A question needs ${MIN_OPTIONS} to ${MAX_OPTIONS} options.`
  const image = draft.image ? fileProblem("question_image", draft.image) : undefined
  if (image) errors.image = image
  const bodies: Record<number, string> = {}
  draft.options.forEach((o, i) => {
    const t = o.body.trim()
    if (t.length < 1) bodies[i] = "Write the option."
    else if (t.length > OPTION_MAX) bodies[i] = `Keep the option within ${OPTION_MAX} characters.`
  })
  if (Object.keys(bodies).length > 0) errors.optionBodies = bodies
  if (!errors.options && draft.options.filter((o) => o.isCorrect).length !== 1) errors.options = "Mark exactly one option as the right answer."

  if (Object.keys(errors).length > 0) return { body: null, errors }
  const body: QuestionInput = {
    body: text,
    defaultMarks: marks,
    options: draft.options.map((o) => ({ body: o.body.trim(), isCorrect: o.isCorrect })),
  }
  if (needLecturer) body.lecturerId = draft.lecturerId
  const explanation = draft.explanation.trim()
  if (explanation) body.explanation = explanation
  if (draft.imageFileId) body.imageFileId = draft.imageFileId
  return { body, errors: null }
}
