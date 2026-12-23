export type AuditEntry = {
  id: string
  at: string
  /** null for scheduled jobs and system actions. */
  actorUserId: string | null
  actorName: string
  action: string
  entityType: string
  entityId: string | null
  reason: string | null
}

/** One entry with its data. Secret fields arrive already masked by the server. */
export type AuditEntryDetail = AuditEntry & { before: unknown; after: unknown }

export type AuditFacets = {
  actors: { id: string; name: string }[]
  actions: string[]
  entityTypes: string[]
  total: number
  system: number
  timezone: string
  /** Today in the organization's timezone, YYYY-MM-DD. */
  today: string
}

export type AuditParams = {
  search: string
  actor: string
  action: string
  entityType: string
  from: string
  to: string
  /** 0-based. */
  page: number
}
