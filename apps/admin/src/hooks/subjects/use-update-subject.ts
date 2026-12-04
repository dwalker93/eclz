import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { subjectKeys } from "./keys"
import type { SubjectInput, SubjectRow } from "./types"

/** `PATCH /admin/subjects/:id` (name, code). */
export function useUpdateSubject() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: SubjectInput & { id: string }) => api<{ subject: SubjectRow }>(`/admin/subjects/${id}`, { method: "PATCH", body: input }).then((r) => r.subject),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: subjectKeys.all }),
  })
}
