import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { termKeys } from "./keys"
import type { TermRow } from "./types"

/** `GET /admin/terms`: every term, newest first. Any staff member may read them (class setup uses the same list as a pick-list). */
export function useTerms() {
  return useQuery({
    queryKey: termKeys.list(),
    queryFn: ({ signal }) => api<{ terms: TermRow[] }>("/admin/terms", { signal }).then((r) => r.terms),
  })
}
