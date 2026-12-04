import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { subjectKeys } from "./keys"
import type { SubjectInput, SubjectRow } from "./types"

/** `POST /admin/subjects`. */
export function useCreateSubject() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: SubjectInput) => api<{ subject: SubjectRow }>("/admin/subjects", { method: "POST", body: input }).then((r) => r.subject),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: subjectKeys.all }),
  })
}
