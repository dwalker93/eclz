import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { branchKeys } from "@/hooks/branches/keys"
import { gradeLevelKeys } from "@/hooks/grade-levels/keys"
import { lecturerKeys } from "@/hooks/lecturers/keys"
import { subjectKeys } from "@/hooks/subjects/keys"
import { termKeys } from "@/hooks/terms/keys"
import { courseKeys } from "./keys"
import type { ClassSetupInput, CreatedClasses } from "./types"

/** `POST /admin/courses/classes`: a group and one class per chosen grade, each with its price, slot and teacher, in one step. */
export function useCreateClasses() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ClassSetupInput) => api<{ setup: CreatedClasses }>("/admin/courses/classes", { method: "POST", body: input }).then((r) => r.setup),
    // Branches, subjects, grades, terms and teachers all show course counts, which new classes move.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: courseKeys.all }),
        queryClient.invalidateQueries({ queryKey: subjectKeys.all }),
        queryClient.invalidateQueries({ queryKey: branchKeys.all }),
        queryClient.invalidateQueries({ queryKey: lecturerKeys.all }),
        queryClient.invalidateQueries({ queryKey: gradeLevelKeys.all }),
        queryClient.invalidateQueries({ queryKey: termKeys.all }),
      ]),
  })
}
