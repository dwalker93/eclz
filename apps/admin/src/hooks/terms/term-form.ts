import { isCalendarDay } from "@/hooks/courses/program-form"
import type { TermEdit, TermInput, TermRow } from "./types"

export const TERM_NAME_MAX = 120

/** What the term form holds while it is being filled in. */
export type TermFormState = { name: string; startsOn: string; endsOn: string; isCurrent: boolean }

export type TermFormErrors = Partial<Record<keyof TermFormState, string>>

export function termFormFrom(term?: TermRow | null): TermFormState {
  return { name: term?.name ?? "", startsOn: term?.startsOn ?? "", endsOn: term?.endsOn ?? "", isCurrent: term?.isCurrent ?? false }
}

const tidy = (v: string) => v.trim().replace(/\s+/g, " ")

/**
 * Checks the whole form (the dates only when they can change) and returns what to send: everything for a new term, only the changed fields when
 * editing one. An edit that changes nothing gives an empty object, and the caller closes without a request.
 */
export function parseTermForm(
  form: TermFormState,
  original?: TermRow | null
): { ok: true; input: TermEdit } | { ok: false; errors: TermFormErrors } {
  const errors: TermFormErrors = {}
  const name = tidy(form.name)
  const datesFixed = original?.datesLocked === true
  if (!name) errors.name = "Term name is required."
  else if (name.length > TERM_NAME_MAX) errors.name = `Term name is at most ${TERM_NAME_MAX} characters.`
  if (!datesFixed) {
    if (!form.startsOn) errors.startsOn = "Start date is required."
    else if (!isCalendarDay(form.startsOn)) errors.startsOn = "Enter a real start date."
    if (!form.endsOn) errors.endsOn = "End date is required."
    else if (!isCalendarDay(form.endsOn)) errors.endsOn = "Enter a real end date."
    else if (!errors.startsOn && form.endsOn < form.startsOn) errors.endsOn = "End date must be on or after the start date."
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  if (!original) return { ok: true, input: { name, startsOn: form.startsOn, endsOn: form.endsOn, isCurrent: form.isCurrent } satisfies TermInput }
  const input: TermEdit = {}
  if (name !== original.name) input.name = name
  if (!datesFixed && form.startsOn !== original.startsOn) input.startsOn = form.startsOn
  if (!datesFixed && form.endsOn !== original.endsOn) input.endsOn = form.endsOn
  if (form.isCurrent !== original.isCurrent) input.isCurrent = form.isCurrent
  return { ok: true, input }
}
