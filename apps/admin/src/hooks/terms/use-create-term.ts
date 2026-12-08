import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { termKeys } from "./keys"
import type { TermInput, TermRow } from "./types"

/** `POST /admin/terms` (an all-branches `courses.manage`). Making the term current clears the previous one, so the whole list is refetched. */
export function useCreateTerm() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: TermInput) => api<{ term: TermRow }>("/admin/terms", { method: "POST", body: input }).then((r) => r.term),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: termKeys.all }),
  })
}
