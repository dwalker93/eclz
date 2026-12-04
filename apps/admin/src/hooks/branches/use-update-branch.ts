import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { branchKeys } from "./keys"
import type { BranchInput, BranchRow } from "./types"

/** `PATCH /admin/branches/:id` (name, address, phone). */
export function useUpdateBranch() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: BranchInput & { id: string }) => api<{ branch: BranchRow }>(`/admin/branches/${id}`, { method: "PATCH", body: input }).then((r) => r.branch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: branchKeys.all }),
  })
}
