/** A real calendar day, written `YYYY-MM-DD` (no month 13, no 31 February). */
export function isCalendarDay(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v)
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d
}

/** The effective date and note of a new run or a changed date; an empty date means "the default" for a new run. */
export function parseSetup(f: { effectiveDate: string; note: string }, opts: { dateRequired: boolean }): { ok: true; value: { effectiveDate?: string; note?: string } } | { ok: false; errors: { effectiveDate?: string; note?: string } } {
  const errors: { effectiveDate?: string; note?: string } = {}
  const date = f.effectiveDate.trim()
  if (!date && opts.dateRequired) errors.effectiveDate = "Choose the effective date."
  else if (date && !isCalendarDay(date)) errors.effectiveDate = "Use a real date."
  const note = f.note.trim().replace(/\s+/g, " ")
  if (note.length > 300) errors.note = "At most 300 characters."
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return { ok: true, value: { ...(date ? { effectiveDate: date } : {}), ...(note ? { note } : {}) } }
}

/** A move needs a target class; the other decisions send none. */
export function parseItemDecision(f: { decision: "move" | "stay" | "skip" | "needs_review"; toCourseId: string | null; note: string }): { ok: true; value: { decision: typeof f.decision; toCourseId: string | null; note: string | null } } | { ok: false; error: string } {
  if (f.decision === "move" && !f.toCourseId) return { ok: false, error: "Choose the class to move to." }
  const note = f.note.trim().replace(/\s+/g, " ")
  if (note.length > 300) return { ok: false, error: "The note is at most 300 characters." }
  return { ok: true, value: { decision: f.decision, toCourseId: f.decision === "move" ? f.toCourseId : null, note: note || null } }
}
