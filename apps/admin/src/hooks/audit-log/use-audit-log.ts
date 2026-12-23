import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { listQuery } from "./audit-view"
import type { AuditEntry, AuditEntryDetail, AuditFacets, AuditParams } from "./types"

const root = ["audit-log"] as const

/** `GET /admin/audit-log`: one page, newest first. The previous page stays while the next loads; the screen shows rows only for a settled answer. */
export function useAuditEntries(params: AuditParams) {
  return useQuery({
    queryKey: [...root, "list", params] as const,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<{ entries: AuditEntry[]; total: number }>(`/admin/audit-log?${listQuery(params)}`, { signal }),
  })
}

/** `GET /admin/audit-log/facets`: the filter choices, the totals, the organization's timezone and today. */
export function useAuditFacets() {
  return useQuery({
    queryKey: [...root, "facets"] as const,
    queryFn: ({ signal }) => api<AuditFacets>("/admin/audit-log/facets", { signal }),
  })
}

/** `GET /admin/audit-log/:id`: off while no entry is open. An entry never changes once written. */
export function useAuditEntry(id: string | null) {
  return useQuery({
    queryKey: [...root, "entry", id ?? ""] as const,
    enabled: id !== null,
    queryFn: ({ signal }) => api<{ entry: AuditEntryDetail }>(`/admin/audit-log/${id}`, { signal }),
  })
}
