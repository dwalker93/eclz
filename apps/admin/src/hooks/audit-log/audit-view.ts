import { formatInstant } from "@/hooks/payments/payment-view"
import type { AuditFacets, AuditParams } from "./types"

export const ALL = "all"
export const SYSTEM = "system"
export const AUDIT_PAGE_SIZE = 10
/** What the server puts in place of a secret value. */
export const MASK = "••••"

export const emptyFilters = { search: "", actor: ALL, action: ALL, entityType: ALL, from: "", to: "" }

export const rangeOptions = [
  { value: ALL, label: "All time" },
  { value: "today", label: "Today" },
  { value: "7d", label: "Last 7 days" },
  { value: "30d", label: "Last 30 days" },
]

/** A day sent to the server: a half-typed year in a date field (0002) is not a filter yet. */
const fullDay = (v: string) => /^(19|20)\d\d-\d\d-\d\d$/.test(v)

export function listQuery(p: AuditParams): string {
  const q = new URLSearchParams()
  if (p.search.trim()) q.set("q", p.search.trim())
  if (p.actor !== ALL) q.set("actor", p.actor)
  if (p.action !== ALL) q.set("action", p.action)
  if (p.entityType !== ALL) q.set("entityType", p.entityType)
  if (fullDay(p.from)) q.set("from", p.from)
  if (fullDay(p.to)) q.set("to", p.to)
  q.set("limit", String(AUDIT_PAGE_SIZE))
  q.set("offset", String(p.page * AUDIT_PAGE_SIZE))
  return q.toString()
}

export const hasFilters = (f: typeof emptyFilters) => (Object.keys(emptyFilters) as (keyof typeof emptyFilters)[]).some((k) => f[k] !== emptyFilters[k])

/** The from and to of a preset, counted back from the organization's today. */
export function presetRange(preset: string, today: string): { from: string; to: string } {
  const back = { today: 0, "7d": 6, "30d": 29 }[preset]
  if (back === undefined) return { from: "", to: "" }
  const d = new Date(`${today}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - back)
  return { from: d.toISOString().slice(0, 10), to: today }
}

/** "fee_rate" as "Fee rate". */
export function entityTypeLabel(type: string): string {
  const words = type.replace(/_/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The table stores a type and an id only; the list shows the id's first block. */
export const shortId = (id: string | null) => (id ? id.slice(0, 8) : "—")

export function actorOptions(facets: AuditFacets | undefined) {
  return [
    { value: ALL, label: "All actors" },
    ...(facets && facets.system > 0 ? [{ value: SYSTEM, label: "System" }] : []),
    ...(facets?.actors ?? []).map((a) => ({ value: a.id, label: a.name })),
  ]
}

export const actionOptions = (facets: AuditFacets | undefined) => [{ value: ALL, label: "All actions" }, ...(facets?.actions ?? []).map((v) => ({ value: v, label: v }))]

export const entityTypeOptions = (facets: AuditFacets | undefined) => [{ value: ALL, label: "All record types" }, ...(facets?.entityTypes ?? []).map((v) => ({ value: v, label: entityTypeLabel(v) }))]

export function summaryOf(f: AuditFacets) {
  return { total: f.total, system: f.system, byPeople: f.total - f.system, actors: f.actors.length + (f.system > 0 ? 1 : 0), entityTypes: f.entityTypes.length }
}

/** How many top-level fields a side of the change has; 0 when it is not an object. */
export const fieldCount = (v: unknown) => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.keys(v).length : 0)

export function truncateValue(value: string, max = 64) {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

/** A time in the organization's timezone, or nothing until the timezone is known: a UTC time would read as a local one. */
export const entryTime = (at: string, timeZone: string | null) => (timeZone ? formatInstant(at, timeZone) : "…")
