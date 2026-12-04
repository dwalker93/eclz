import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { branchKeys } from "./keys"
import type { BranchRow } from "./types"

/** `POST /admin/branches/:id/default`. Two rows change (the old and the new default), so the whole list is refreshed. */
export function useSetDefaultBranch() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api<{ branch: BranchRow }>(`/admin/branches/${id}/default`, { method: "POST" }).then((r) => r.branch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: branchKeys.all }),
  })
}
