import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { branchKeys } from "./keys"
import type { BranchInput, BranchRow } from "./types"

/** `POST /admin/branches`. A new default replaces the old one on the server, so the whole list is refreshed. */
export function useCreateBranch() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: BranchInput & { isDefault: boolean }) => api<{ branch: BranchRow }>("/admin/branches", { method: "POST", body: input }).then((r) => r.branch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: branchKeys.all }),
  })
}
