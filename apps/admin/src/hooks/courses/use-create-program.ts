import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { branchKeys } from "@/hooks/branches/keys"
import { lecturerKeys } from "@/hooks/lecturers/keys"
import { subjectKeys } from "@/hooks/subjects/keys"
import { courseKeys } from "./keys"
import type { CreatedProgram, ProgramInput } from "./types"

/** `POST /admin/courses/programs`: a program with its intake, default fee and optional teacher, in one step. */
export function useCreateProgram() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: ProgramInput) => api<{ program: CreatedProgram }>("/admin/courses/programs", { method: "POST", body: input }).then((r) => r.program),
    // Branches, subjects and teachers all show course counts, which a new course moves.
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: courseKeys.all }),
        queryClient.invalidateQueries({ queryKey: subjectKeys.all }),
        queryClient.invalidateQueries({ queryKey: branchKeys.all }),
        queryClient.invalidateQueries({ queryKey: lecturerKeys.all }),
      ]),
  })
}
