import { instantInZone } from "@/hooks/exams/exam-form"
import { GLOBAL } from "./notice-view"
import type { CreateNoticeInput, NoticeRow, NoticeTarget, UpdateNoticeInput } from "./types"

export type NoticeDraft = {
  title: string
  body: string
  /** A branch id, or `global`. */
  branch: string
  publish: "now" | "schedule"
  /** `datetime-local` values, read in the organization's timezone. */
  publishAt: string
  expiresAt: string
  targets: NoticeTarget[]
}

export type DraftErrors = Partial<Record<"title" | "body" | "targets" | "publishAt" | "expiresAt", string>>

export const emptyDraft: NoticeDraft = { title: "", body: "", branch: GLOBAL, publish: "now", publishAt: "", expiresAt: "", targets: [] }

/** An instant as a `datetime-local` value in the organization's timezone. */
export function toLocalInput(iso: string | null, timeZone: string): string {
  if (!iso) return ""
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(iso))
  const p = (t: string) => parts.find((x) => x.type === t)?.value ?? ""
  return `${p("year")}-${p("month")}-${p("day")}T${p("hour")}:${p("minute")}`
}

export function fromLocalInput(value: string, timeZone: string): string | null {
  const [day = "", time = ""] = value.split("T")
  return instantInZone(day, time.slice(0, 5), timeZone)
}

/** The server's limit on the audiences of one notice. */
export const MAX_TARGETS = 50

/** Everyone replaces the other targets and any other replaces Everyone; the same target is added once. */
export function addTarget(targets: NoticeTarget[], next: NoticeTarget): NoticeTarget[] {
  if (next.type === "all") return [next]
  if (targets.some((t) => t.type === next.type && t.id === next.id)) return targets
  const kept = targets.filter((t) => t.type !== "all")
  return kept.length >= MAX_TARGETS ? targets : [...kept, next]
}

/** Classes and students belong to a branch, so they are dropped when the notice moves to another. */
export const targetsForNewBranch = (targets: NoticeTarget[]) => targets.filter((t) => t.type !== "course" && t.type !== "student")

function textErrors(d: NoticeDraft, errors: DraftErrors) {
  const title = d.title.trim()
  const body = d.body.trim()
  if (!title) errors.title = "Enter a title."
  else if (title.length > 200) errors.title = "Keep the title to 200 characters."
  if (!body) errors.body = "Enter the notice."
  else if (body.length > 10000) errors.body = "Keep the notice to 10,000 characters."
}

export function validateNew(d: NoticeDraft, timeZone: string, now: Date): { body: CreateNoticeInput; errors: null } | { body: null; errors: DraftErrors } {
  const errors: DraftErrors = {}
  textErrors(d, errors)
  if (d.targets.length === 0) errors.targets = "Add who should see the notice."
  else if (d.targets.length > MAX_TARGETS) errors.targets = `Choose at most ${MAX_TARGETS} audiences.`
  let publishAt: string | undefined
  if (d.publish === "schedule") {
    const at = fromLocalInput(d.publishAt, timeZone)
    if (!at) errors.publishAt = "Enter the day and time to publish."
    else if (new Date(at) <= now) errors.publishAt = "Choose a time that is still to come."
    else publishAt = at
  }
  let expiresAt: string | null = null
  if (d.expiresAt) {
    expiresAt = fromLocalInput(d.expiresAt, timeZone)
    if (!expiresAt) errors.expiresAt = "Enter a complete day and time, or leave it empty."
    else if (new Date(expiresAt) <= (publishAt ? new Date(publishAt) : now)) errors.expiresAt = "The expiry must be after the publish time."
  }
  if (Object.keys(errors).length > 0) return { body: null, errors }
  return {
    errors: null,
    body: {
      branchId: d.branch === GLOBAL ? null : d.branch,
      title: d.title.trim(),
      body: d.body.trim(),
      ...(publishAt ? { publishAt } : {}),
      expiresAt,
      targets: d.targets.map((t) => (t.type === "all" ? { type: "all" as const } : { type: t.type, id: t.id! })),
    },
  }
}

export function draftOf(n: NoticeRow, timeZone: string): NoticeDraft {
  return { ...emptyDraft, title: n.title, body: n.body, branch: n.branchId ?? GLOBAL, expiresAt: toLocalInput(n.expiresAt, timeZone), targets: n.targets }
}

/**
 * Only the fields that differ from what the dialog opened with, so another manager's change to the rest is not written back. The expiry is compared as
 * typed: the stored instant may carry seconds the field does not show.
 */
export function validateEdit(d: NoticeDraft, opened: NoticeDraft, publishedAt: string, timeZone: string): { body: UpdateNoticeInput; errors: null } | { body: null; errors: DraftErrors } {
  const errors: DraftErrors = {}
  textErrors(d, errors)
  const body: UpdateNoticeInput = {}
  if (d.title.trim() !== opened.title.trim()) body.title = d.title.trim()
  if (d.body.trim() !== opened.body.trim()) body.body = d.body.trim()
  if (d.expiresAt !== opened.expiresAt) {
    const at = d.expiresAt ? fromLocalInput(d.expiresAt, timeZone) : null
    if (d.expiresAt && !at) errors.expiresAt = "Enter a complete day and time, or leave it empty."
    else if (at && new Date(at) <= new Date(publishedAt)) errors.expiresAt = "The expiry must be after the publish time."
    else body.expiresAt = at
  }
  if (Object.keys(errors).length > 0) return { body: null, errors }
  return { body, errors: null }
}
