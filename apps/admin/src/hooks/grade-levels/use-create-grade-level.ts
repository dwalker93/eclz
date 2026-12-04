import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { gradeLevelKeys } from "./keys"
import type { GradeLevelInput, GradeLevelRow } from "./types"

/** `POST /admin/grade-levels`: adds a grade after the last one. */
export function useCreateGradeLevel() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: GradeLevelInput) => api<{ gradeLevel: GradeLevelRow }>("/admin/grade-levels", { method: "POST", body: input }).then((r) => r.gradeLevel),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: gradeLevelKeys.all }),
  })
}
