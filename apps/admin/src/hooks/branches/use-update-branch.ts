import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { lecturerKeys } from "@/hooks/lecturers/keys"
import { branchKeys } from "./keys"
import type { BranchInput, BranchRow } from "./types"

/** `PATCH /admin/branches/:id` (name, address, phone). */
export function useUpdateBranch() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: BranchInput & { id: string }) => api<{ branch: BranchRow }>(`/admin/branches/${id}`, { method: "PATCH", body: input }).then((r) => r.branch),
    // Lecturers carry their branches' names, so a rename refreshes them too.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: branchKeys.all }),
        queryClient.invalidateQueries({ queryKey: lecturerKeys.all }),
      ]),
  })
}
