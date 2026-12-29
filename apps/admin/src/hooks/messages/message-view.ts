import type { NewThread, OfficeInfo, ThreadMessage } from "./types"

export const THREAD_STEP = 30
export const MESSAGE_STEP = 50
/** The most the server returns in one request. */
export const MAX_LIMIT = 5000
export const moreLimit = (limit: number, step: number) => Math.min(limit + step, MAX_LIMIT)
export const LIMITS = { subject: 200, body: 4000, participants: 50 }

const format = (iso: string, timeZone: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone, ...options }).format(new Date(iso))

/** The calendar day of an instant in the organization's time zone, as YYYY-MM-DD. */
export const dayKey = (iso: string, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso))

export const clockTime = (iso: string, timeZone: string) => format(iso, timeZone, { hour: "numeric", minute: "2-digit", hour12: true })

export function dayHeading(day: string, timeZone: string, now: Date): string {
  if (day === dayKey(now.toISOString(), timeZone)) return "Today"
  // One calendar day back, not 24 hours: a day with a clock change is 23 or 25 hours long.
  const previous = new Date(`${dayKey(now.toISOString(), timeZone)}T00:00:00Z`)
  previous.setUTCDate(previous.getUTCDate() - 1)
  if (day === previous.toISOString().slice(0, 10)) return "Yesterday"
  return format(`${day}T00:00:00Z`, "UTC", { day: "numeric", month: "short", year: "numeric" })
}

/** The time for today's conversations, the date for older ones. */
export function listTime(iso: string, timeZone: string, now: Date): string {
  if (dayKey(iso, timeZone) === dayKey(now.toISOString(), timeZone)) return clockTime(iso, timeZone)
  const sameYear = dayKey(iso, timeZone).slice(0, 4) === dayKey(now.toISOString(), timeZone).slice(0, 4)
  return format(iso, timeZone, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })
}

export function groupByDay(messages: ThreadMessage[], timeZone: string): { day: string; messages: ThreadMessage[] }[] {
  const groups: { day: string; messages: ThreadMessage[] }[] = []
  for (const message of messages) {
    const day = dayKey(message.sentAt, timeZone)
    const last = groups.at(-1)
    if (last?.day === day) last.messages.push(message)
    else groups.push({ day, messages: [message] })
  }
  return groups
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? "?") + (parts.length > 1 ? parts.at(-1)![0] : "")).toUpperCase()
}

export function peopleSummary(others: { name: string }[]): string {
  if (others.length === 0) return "Only you"
  const shown = others.slice(0, 2).map((p) => p.name).join(", ")
  return others.length > 2 ? `${shown} +${others.length - 2}` : shown
}

/** Who a family conversation is from and about. */
export const officeSummary = (o: OfficeInfo) => (o.relation === "parent" ? `${o.from}, parent of ${o.student}` : `${o.from}, student`)

export function listQuery(p: { search: string; unreadOnly: boolean; limit: number }): string {
  const q = new URLSearchParams({ limit: String(p.limit) })
  if (p.search.trim()) q.set("search", p.search.trim())
  if (p.unreadOnly) q.set("unread", "true")
  return q.toString()
}

export function newThreadErrors(input: NewThread): string[] {
  const errors: string[] = []
  if (!input.subject.trim()) errors.push("Subject is required.")
  else if (input.subject.trim().length > LIMITS.subject) errors.push(`Subject can be at most ${LIMITS.subject} characters.`)
  if (input.participantIds.length === 0) errors.push("Select at least one person.")
  else if (input.participantIds.length > LIMITS.participants) errors.push(`Select at most ${LIMITS.participants} people.`)
  if (input.body.trim().length > LIMITS.body) errors.push(`The message can be at most ${LIMITS.body} characters.`)
  return errors
}
