import type { Channel, ChannelState, DeliveryParams, DeliveryRow, Status, Template } from "./types"

export const ALL = "all"
export const DELIVERY_PAGE_SIZE = 10

export const channelLabels: Record<Channel, string> = { in_app: "In-app", sms: "SMS", email: "Email", push: "Push" }
export const statusLabels: Record<Status, string> = { queued: "Queued", sending: "Sending", sent: "Sent", failed: "Failed", unconfirmed: "Outcome unknown" }

const eventLabels: Record<string, string> = {
  payment_submitted: "Payment submitted",
  payment_verified: "Payment verified",
  payment_rejected: "Payment rejected",
  receipt_issued: "Receipt issued",
  installment_due: "Payment due soon",
  installment_overdue: "Payment overdue",
  attendance_marked: "Absent from class",
  class_reminder: "Class reminder",
  class_cancelled: "Class cancelled",
  exam_published: "New exam",
  notice: "Notice",
}
export const eventLabel = (event: string) => eventLabels[event] ?? event

const options = (all: string, labels: Record<string, string>) => [{ value: ALL, label: all }, ...Object.entries(labels).map(([value, label]) => ({ value, label }))]
export const channelOptions = options("All channels", channelLabels)
export const statusOptions = options("All statuses", statusLabels)
export const eventOptions = options("All events", eventLabels)

export const emptyFilters = { search: "", channel: ALL, status: ALL, event: ALL }

export const hasFilters = (f: typeof emptyFilters) => (Object.keys(emptyFilters) as (keyof typeof emptyFilters)[]).some((k) => f[k] !== emptyFilters[k])

export function listQuery(p: DeliveryParams): string {
  const q = new URLSearchParams()
  if (p.search.trim()) q.set("search", p.search.trim())
  if (p.channel !== ALL) q.set("channel", p.channel)
  if (p.status !== ALL) q.set("status", p.status)
  if (p.event !== ALL) q.set("event", p.event)
  q.set("limit", String(DELIVERY_PAGE_SIZE))
  q.set("offset", String(p.page * DELIVERY_PAGE_SIZE))
  return q.toString()
}

/** What an operator may do with a row: a failed external message can be sent again, an unknown outcome must be answered. */
export function actionFor(row: Pick<DeliveryRow, "status" | "channel">): "retry" | "resolve" | null {
  if (row.channel === "in_app") return null
  return row.status === "failed" ? "retry" : row.status === "unconfirmed" ? "resolve" : null
}

/** Why a channel's switch cannot be turned on, or null when it can. */
export function channelBlock(c: ChannelState): string | null {
  if (!c.available) return c.channel === "sms" ? "Not available: the SMS provider settings are missing on the server." : "Not available: no provider is set up for this channel."
  return c.moduleOn ? null : "Not available: the module is switched off for this organization."
}

const samples: Record<string, string> = {
  studentName: "Nimali Perera",
  courseName: "Grade 10 Mathematics",
  sessionDate: "2026-11-16",
  examTitle: "Term test 2",
  opensAt: "20 Nov 2026, 9:00 am",
  closesAt: "20 Nov 2026, 11:00 am",
  examDate: "20 Nov 2026",
  amountDue: "4,500.00",
  dueDate: "2026-11-30",
}

/** The server reads `{{student_name}}` and `{{studentName}}` alike. */
const camel = (name: string) => name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())

/** The message with example values, filled the way the server fills it. */
export const preview = (text: string) => text.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_, key: string) => samples[key] ?? samples[camel(key)] ?? "")

export function unknownPlaceholder(text: string, known: string[]): string | null {
  return [...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((m) => m[1]!).find((name) => !known.includes(camel(name))) ?? null
}

/** The request body, or what is wrong. SMS has no subject. */
export function validateTemplate(t: Template, subject: string, body: string): { body: { subject?: string; body: string }; error: null } | { body: null; error: string } {
  const hasSubject = t.channel !== "sms"
  const fail = (error: string) => ({ body: null, error })
  if (hasSubject && !subject.trim()) return fail("Enter a subject.")
  if (hasSubject && subject.trim().length > 200) return fail("Keep the subject to 200 characters.")
  if (!body.trim()) return fail("Enter the message.")
  if (body.trim().length > 1000) return fail("Keep the message to 1,000 characters.")
  const unknown = unknownPlaceholder(`${hasSubject ? subject : ""} ${body}`, t.placeholders)
  if (unknown !== null) return fail(`{{${unknown}}} is not a placeholder of this message.`)
  return { error: null, body: { ...(hasSubject ? { subject: subject.trim() } : {}), body: body.trim() } }
}

/** What the detail sheet says about the latest attempt when nothing was kept of it, or null when there is something to show. */
export function attemptNote(row: Pick<DeliveryRow, "attempts" | "attemptedAt" | "status">): string | null {
  if (row.attemptedAt) return null
  if (row.status === "queued" && row.attempts === 0) return "No attempt has been recorded."
  if (row.attempts === 0) return "Not recorded for this message."
  return row.status === "sending" ? "No send has started yet." : "No send was recorded as started on the latest attempt."
}
