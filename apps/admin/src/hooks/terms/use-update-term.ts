import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { courseKeys } from "@/hooks/courses/keys"
import { termKeys } from "./keys"
import type { TermEdit, TermRow } from "./types"

/** `PATCH /admin/terms/:id` (name, dates, current flag). The dates are refused once a per-term fee has been billed in the term. */
export function useUpdateTerm() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: TermEdit & { id: string }) => api<{ term: TermRow }>(`/admin/terms/${id}`, { method: "PATCH", body: input }).then((r) => r.term),
    // Course rows show their term's name.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: termKeys.all }),
        queryClient.invalidateQueries({ queryKey: courseKeys.all }),
      ]),
  })
}
