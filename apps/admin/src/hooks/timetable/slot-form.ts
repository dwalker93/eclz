import type { SlotEdit, SlotInput, SlotRow } from "./types"

const ROOM_MAX = 60
const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/

export type SlotFormState = {
  courseId: string
  intakeId: string
  weekday: string
  startsAt: string
  endsAt: string
  room: string
}
export type SlotFormErrors = Partial<Record<keyof SlotFormState, string>>

/** An empty form for a new slot, or the current values of a slot being edited. */
export function slotFormFrom(slot?: SlotRow | null): SlotFormState {
  return slot
    ? {
        courseId: slot.course.id,
        intakeId: slot.intake?.id ?? "",
        weekday: String(slot.weekday),
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        room: slot.room ?? "",
      }
    : {
        courseId: "",
        intakeId: "",
        weekday: "",
        startsAt: "",
        endsAt: "",
        room: "",
      }
}

const minutes = (t: string) =>
  Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const tidy = (s: string) => s.trim().replace(/\s+/g, " ")

/** The checks every field can have; the server checks them all again, and the clash rules only the server can decide. */
export function parseSlotForm(
  f: SlotFormState,
  needsCourse: boolean
): { ok: true; input: SlotInput } | { ok: false; errors: SlotFormErrors } {
  const errors: SlotFormErrors = {}
  if (needsCourse && !f.courseId)
    errors.courseId = "Choose the class or program."
  const weekday = Number(f.weekday)
  if (!f.weekday || !Number.isInteger(weekday) || weekday < 1 || weekday > 7)
    errors.weekday = "Choose the day."
  if (!f.startsAt) errors.startsAt = "Choose the start time."
  else if (!CLOCK.test(f.startsAt)) errors.startsAt = "Enter a real time."
  if (!f.endsAt) errors.endsAt = "Choose the end time."
  else if (!CLOCK.test(f.endsAt)) errors.endsAt = "Enter a real time."
  else if (!errors.startsAt && minutes(f.endsAt) <= minutes(f.startsAt))
    errors.endsAt = "The slot must end after it starts."
  const room = tidy(f.room)
  if (room.length > ROOM_MAX)
    errors.room = `A room name is at most ${ROOM_MAX} characters.`
  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    input: {
      courseId: f.courseId,
      intakeId: f.intakeId || null,
      weekday,
      startsAt: f.startsAt,
      endsAt: f.endsAt,
      room: room || null,
    },
  }
}

/** Only what changed. An empty `input` means nothing changed, so the dialog closes without a request. */
export function parseSlotEdit(
  f: SlotFormState,
  original: SlotRow
): { ok: true; input: SlotEdit } | { ok: false; errors: SlotFormErrors } {
  const r = parseSlotForm(f, false)
  if (!r.ok) return r
  const p = r.input
  const input: SlotEdit = {
    ...(p.weekday !== original.weekday ? { weekday: p.weekday } : {}),
    ...(p.startsAt !== original.startsAt ? { startsAt: p.startsAt } : {}),
    ...(p.endsAt !== original.endsAt ? { endsAt: p.endsAt } : {}),
    ...(p.room !== original.room ? { room: p.room } : {}),
    ...(p.intakeId !== (original.intake?.id ?? null)
      ? { intakeId: p.intakeId }
      : {}),
  }
  return { ok: true, input }
}
