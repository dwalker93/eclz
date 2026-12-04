import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { gradeLevelKeys } from "./keys"
import type { GradeLevelInput, GradeLevelRow } from "./types"

/** `PATCH /admin/grade-levels/:id`: rename or change the stage. The ordinal stays. */
export function useUpdateGradeLevel() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: GradeLevelInput & { id: string }) => api<{ gradeLevel: GradeLevelRow }>(`/admin/grade-levels/${id}`, { method: "PATCH", body: input }).then((r) => r.gradeLevel),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: gradeLevelKeys.all }),
  })
}
