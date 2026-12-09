import { parseAmount } from "./program-form"
import type { ClassSetupInput, FeeFrequency } from "./types"
import type { DeliveryMode } from "@/lib/courses-data"

/** The text of one weekly slot as typed. The weekday is "1" (Monday) to "7", empty until chosen. */
export type SlotText = {
  weekday: string
  startsAt: string
  endsAt: string
  room: string
}

/** One grade of the setup: whether a class is made for it, and its own price, capacity and weekly slot as typed. */
export type ClassGradeRow = {
  gradeLevelId: string
  selected: boolean
  amount: string
  capacity: string
} & SlotText

/** What the class-setup form holds while it is being filled in: everything as the text the person typed or the option they chose. */
export type ClassFormState = {
  branchId: string
  subjectId: string
  termId: string
  groupName: string
  batchLabel: string
  deliveryMode: DeliveryMode
  status: "draft" | "active"
  frequency: FeeFrequency
  feeName: string
  grades: ClassGradeRow[]
  /** When on, `weekday`, `startsAt`, `endsAt` and `room` below apply to every grade and the rows' own slots are ignored. */
  sameForAll: boolean
  /** The slot shared by every grade (only used when `sameForAll`). */
  weekday: string
  startsAt: string
  endsAt: string
  room: string
  /** Empty for no teacher yet. */
  lecturerId: string
}

export type ClassFormErrors = {
  branchId?: string
  subjectId?: string
  termId?: string
  groupName?: string
  batchLabel?: string
  feeName?: string
  weekday?: string
  startsAt?: string
  endsAt?: string
  room?: string
  /** For the whole grade list (none chosen, too many). */
  grades?: string
  /** One message per grade id, for the row's own price, capacity or slot (the slot fields only when the grades do not share one). */
  rows?: Record<
    string,
    {
      amount?: string
      capacity?: string
      weekday?: string
      startsAt?: string
      endsAt?: string
      room?: string
    }
  >
}

export const CLASS_NAME_MAX = 120
export const BATCH_MAX = 50
export const ROOM_MAX = 60
export const GRADES_MAX = 20
const CAPACITY_MAX = 100_000

export function emptyClassForm(
  gradeIds: string[] = [],
  branchId = ""
): ClassFormState {
  return {
    branchId,
    subjectId: "",
    termId: "",
    groupName: "",
    batchLabel: "",
    deliveryMode: "physical",
    status: "draft",
    frequency: "monthly",
    feeName: "",
    grades: gradeIds.map((gradeLevelId) => ({
      gradeLevelId,
      selected: false,
      amount: "",
      capacity: "",
      weekday: "",
      startsAt: "",
      endsAt: "",
      room: "",
    })),
    sameForAll: false,
    weekday: "",
    startsAt: "",
    endsAt: "",
    room: "",
    lecturerId: "",
  }
}

const tidy = (v: string) => v.trim().replace(/\s+/g, " ")

/** "HH:MM" on a 24-hour clock, in minutes since midnight; undefined for anything else (a time input gives this, pasted text may not). */
export function minutesOf(v: string): number | undefined {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(v.trim())
  return m ? Number(m[1]) * 60 + Number(m[2]) : undefined
}

/** Shortens `s` to at most `n` characters, ending in an ellipsis when it was cut. */
function clip(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1)).trimEnd()}…`
}

/**
 * A generated name `${before}${middle}${after}` that fits CLASS_NAME_MAX. The middle (a subject name) gives way first, down to 12 characters; when the ends (a
 * branch name before, a term name after) are so long that even that does not fit, they are shortened too, so the whole name always fits.
 */
export function fitName(before: string, middle: string, after: string): string {
  if (before.length + middle.length + after.length <= CLASS_NAME_MAX)
    return `${before}${middle}${after}`
  const floor = Math.min(middle.length, 12)
  const room = CLASS_NAME_MAX - before.length - after.length
  if (room >= floor) return `${before}${clip(middle, room)}${after}`
  const budget = CLASS_NAME_MAX - floor
  const half = Math.floor(budget / 2)
  const bLen = Math.min(before.length, Math.max(half, budget - after.length))
  const aLen = Math.min(after.length, budget - bLen)
  const bt = before.trimEnd()
  const sep = before.slice(bt.length)
  const b =
    before.length <= bLen ? before : `${clip(bt, bLen - sep.length)}${sep}`
  const a = clip(after, aLen)
  return `${b}${clip(middle, CLASS_NAME_MAX - b.length - a.length)}${a}`
}

/** The name the server gives a class, so the form can preview it: "<grade> <subject> — <weekday>", shortened the way the server does when it is too long. */
export function className(
  grade: string,
  subject: string,
  weekday: string
): string {
  return fitName(`${grade} `, subject, ` — ${weekday}`)
}

function wholeNumber(v: string): number | null | undefined {
  const t = v.trim()
  if (!t) return null
  if (!/^\d+$/.test(t)) return undefined
  const n = Number(t)
  return n >= 1 && n <= CAPACITY_MAX ? n : undefined
}

type SlotErrors = {
  weekday?: string
  startsAt?: string
  endsAt?: string
  room?: string
}

/** One slot's text to the request's slot, or what is wrong with each of its fields. */
function parseSlot(t: SlotText): {
  slot?: ClassSetupInput["grades"][number]["slot"]
  errors: SlotErrors
} {
  const errors: SlotErrors = {}
  const weekday = Number(t.weekday)
  if (!t.weekday || !Number.isInteger(weekday) || weekday < 1 || weekday > 7)
    errors.weekday = "Choose the day of the week."
  const from = minutesOf(t.startsAt)
  const to = minutesOf(t.endsAt)
  if (!t.startsAt.trim()) errors.startsAt = "Choose the start time."
  else if (from === undefined) errors.startsAt = "Enter a time such as 08:00."
  if (!t.endsAt.trim()) errors.endsAt = "Choose the end time."
  else if (to === undefined) errors.endsAt = "Enter a time such as 10:00."
  else if (from !== undefined && to <= from)
    errors.endsAt = "The class must end after it starts."
  const room = tidy(t.room)
  if (room.length > ROOM_MAX)
    errors.room = `Room is at most ${ROOM_MAX} characters.`
  if (Object.keys(errors).length > 0) return { errors }
  return {
    errors,
    slot: {
      weekday,
      startsAt: t.startsAt.trim(),
      endsAt: t.endsAt.trim(),
      ...(room ? { room } : {}),
    },
  }
}

/**
 * Turns the form into the request, or says what is wrong with each field. Only the selected grades are sent, each with its own price (required),
 * capacity (blank for no limit) and weekly slot: its own, or the shared one when `sameForAll` is on. The server checks everything again, and knows
 * what the form cannot: branch access, whether the teacher teaches there.
 */
export function parseClassForm(
  f: ClassFormState
):
  | { ok: true; input: ClassSetupInput }
  | { ok: false; errors: ClassFormErrors } {
  const errors: ClassFormErrors = {}
  if (!f.branchId) errors.branchId = "Choose a branch."
  if (!f.subjectId) errors.subjectId = "Choose a subject."
  if (!f.termId) errors.termId = "Choose a term."
  const groupName = tidy(f.groupName)
  if (groupName.length > CLASS_NAME_MAX)
    errors.groupName = `Group name is at most ${CLASS_NAME_MAX} characters.`
  const batchLabel = f.batchLabel.trim()
  if (batchLabel.length > BATCH_MAX)
    errors.batchLabel = `Batch label is at most ${BATCH_MAX} characters.`
  const feeName = tidy(f.feeName)
  if (feeName.length > CLASS_NAME_MAX)
    errors.feeName = `Fee name is at most ${CLASS_NAME_MAX} characters.`

  const chosen = f.grades.filter((g) => g.selected)
  const grades: ClassSetupInput["grades"] = []
  if (chosen.length === 0) errors.grades = "Choose at least one grade."
  else if (chosen.length > GRADES_MAX)
    errors.grades = `A setup makes at most ${GRADES_MAX} classes.`
  // The shared slot is checked once, and only when it is the one in use.
  const shared = f.sameForAll ? parseSlot(f) : undefined
  if (shared) Object.assign(errors, shared.errors)
  for (const g of chosen) {
    const row: NonNullable<ClassFormErrors["rows"]>[string] = {}
    const amount = parseAmount(g.amount)
    if (!g.amount.trim()) row.amount = "Enter this grade's fee."
    else if (amount === undefined)
      row.amount = "An amount above zero with at most two decimals."
    const capacity = wholeNumber(g.capacity)
    if (capacity === undefined)
      row.capacity = "A whole number of 1 or more, or blank."
    const own = shared ?? parseSlot(g)
    if (!shared) Object.assign(row, own.errors)
    if (Object.keys(row).length > 0) (errors.rows ??= {})[g.gradeLevelId] = row
    else if (own.slot)
      grades.push({
        gradeLevelId: g.gradeLevelId,
        amount: amount!,
        capacity: capacity ?? null,
        slot: own.slot,
      })
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors }
  return {
    ok: true,
    input: {
      branchId: f.branchId,
      subjectId: f.subjectId,
      termId: f.termId,
      ...(groupName ? { groupName } : {}),
      ...(batchLabel ? { batchLabel } : {}),
      deliveryMode: f.deliveryMode,
      status: f.status,
      frequency: f.frequency,
      ...(feeName ? { feeName } : {}),
      grades,
      lecturerId: f.lecturerId || null,
    },
  }
}
