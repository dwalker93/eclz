import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { gradeLevelKeys } from "./keys"
import type { GradeLevelRow } from "./types"

/** `GET /admin/grade-levels`: every grade in ordinal order, with its counts. */
export function useGradeLevels() {
  return useQuery({
    queryKey: gradeLevelKeys.list(),
    queryFn: ({ signal }) => api<{ gradeLevels: GradeLevelRow[] }>("/admin/grade-levels", { signal }).then((r) => r.gradeLevels),
  })
}
