import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { branchKeys } from "./keys"
import type { BranchRow } from "./types"

/** `GET /admin/branches`: the branches the signed-in staff member may see, with their counts. */
export function useBranches() {
  return useQuery({
    queryKey: branchKeys.list(),
    queryFn: ({ signal }) => api<{ branches: BranchRow[] }>("/admin/branches", { signal }).then((r) => r.branches),
  })
}
