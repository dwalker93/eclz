/** What the marks and override dialogs check before asking the server, as plain functions. The server checks everything again and stays the authority. */
import type { EnterMarksInput, OverrideInput, ResultState, RosterRow } from "./types"

export const MAX_ENTRIES = 500
export const GRADE_MAX = 10
export const TEXT_MAX = 300

const MARKS = /^\d{1,6}(\.\d{1,2})?$/

export type MarksDraft = { studentId: string; state: ResultState; marks: string; grade: string; remarks: string }
export type MarksErrors = { rows: Record<string, { marks?: string; grade?: string; remarks?: string }>; reason?: string; form?: string }

/** The dialog's rows: each student's saved marks, grade and remarks (blank when none). A save replaces all three, so the saved ones must be carried along. */
export const marksDrafts = (rows: RosterRow[]): MarksDraft[] =>
  rows.map((r) => ({ studentId: r.studentId, state: r.state, marks: r.marks ?? "", grade: r.grade ?? "", remarks: r.remarks ?? "" }))

/** Whether marks are within 0 and the total, as the server checks them (cents, so 49.999 cannot slip through). */
function marksProblem(text: string, max: string | null): string | null {
  const t = text.trim()
  if (!MARKS.test(t)) return "Enter marks with at most two decimals."
  if (max !== null && Math.round(Number(t) * 100) > Math.round(Number(max) * 100)) return `Marks cannot be more than ${max}.`
  return null
}

const same = (a: string, b: string) => a.trim() === b.trim()

/**
 * The request body for the rows that changed, or what is wrong. A row counts as changed when its marks were typed and differ from the saved marks, or its
 * grade or remarks changed; a row left blank is skipped, never sent as zero. A saved grade and remarks are sent back with a changed row, because the server
 * replaces all three. A change to a released result needs a reason (G8).
 */
export function validateMarks(
  start: MarksDraft[],
  now: MarksDraft[],
  max: string | null,
  reason: string
): { body: EnterMarksInput; errors: null } | { body: null; errors: MarksErrors } {
  const errors: MarksErrors = { rows: {} }
  const entries: EnterMarksInput["entries"] = []
  let touchesReleased = false
  now.forEach((row, i) => {
    const was = start[i]!
    const typed = row.marks.trim() !== ""
    if (!typed) {
      // Grade or remarks without marks would have no marks to go with.
      if (!same(row.grade, was.grade) || !same(row.remarks, was.remarks)) errors.rows[row.studentId] = { marks: "Enter the marks for this student." }
      return
    }
    const changed = !same(row.marks, was.marks) || !same(row.grade, was.grade) || !same(row.remarks, was.remarks)
    if (!changed) return
    const e: { marks?: string; grade?: string; remarks?: string } = {}
    const mp = marksProblem(row.marks, max)
    if (mp) e.marks = mp
    if (row.grade.trim().length > GRADE_MAX) e.grade = `Keep the grade within ${GRADE_MAX} characters.`
    if (row.remarks.trim().length > TEXT_MAX) e.remarks = `Keep the remarks within ${TEXT_MAX} characters.`
    if (Object.keys(e).length > 0) {
      errors.rows[row.studentId] = e
      return
    }
    if (row.state === "released") touchesReleased = true
    const entry: EnterMarksInput["entries"][number] = { studentId: row.studentId, marks: row.marks.trim() }
    if (row.grade.trim()) entry.grade = row.grade.trim()
    if (row.remarks.trim()) entry.remarks = row.remarks.trim()
    entries.push(entry)
  })
  if (Object.keys(errors.rows).length === 0 && entries.length === 0) errors.form = "Nothing to save: enter or change some marks first."
  if (entries.length > MAX_ENTRIES) errors.form = `Save at most ${MAX_ENTRIES} students at a time.`
  const why = reason.trim()
  if (touchesReleased && Object.keys(errors.rows).length === 0 && !errors.form) {
    if (!why) errors.reason = "Say why a released result is being changed."
    else if (why.length > TEXT_MAX) errors.reason = `Keep the reason within ${TEXT_MAX} characters.`
  }
  if (Object.keys(errors.rows).length > 0 || errors.form || errors.reason) return { body: null, errors }
  const body: EnterMarksInput = { entries }
  if (touchesReleased) body.reason = why
  return { body, errors: null }
}

export type OverrideDraft = { marks: string; remarks: string; reason: string }
export type OverrideErrors = Partial<Record<"marks" | "remarks" | "reason", string>>

/** The request body for changing a released online result, or what is wrong. The reason is always required. */
export function validateOverride(draft: OverrideDraft, studentId: string, max: string | null): { body: OverrideInput; errors: null } | { body: null; errors: OverrideErrors } {
  const errors: OverrideErrors = {}
  const mp = marksProblem(draft.marks, max)
  if (mp) errors.marks = mp
  if (draft.remarks.trim().length > TEXT_MAX) errors.remarks = `Keep the remarks within ${TEXT_MAX} characters.`
  const why = draft.reason.trim()
  if (!why) errors.reason = "Say why this result is being changed."
  else if (why.length > TEXT_MAX) errors.reason = `Keep the reason within ${TEXT_MAX} characters.`
  if (Object.keys(errors).length > 0) return { body: null, errors }
  // Always sent, even when empty: an empty remark clears the saved one, and leaving it out would keep it.
  const body: OverrideInput = { studentId, marks: draft.marks.trim(), remarks: draft.remarks.trim(), reason: why }
  return { body, errors: null }
}
