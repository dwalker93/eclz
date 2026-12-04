import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { lecturerKeys } from "./keys"
import type { LecturerInput, LecturerRow } from "./types"

/** `POST /admin/lecturers`. */
export function useCreateLecturer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: LecturerInput) => api<{ lecturer: LecturerRow }>("/admin/lecturers", { method: "POST", body: input }).then((r) => r.lecturer),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: lecturerKeys.all }),
  })
}
