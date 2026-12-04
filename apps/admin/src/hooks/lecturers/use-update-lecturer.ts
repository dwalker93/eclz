import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { lecturerKeys } from "./keys"
import type { LecturerInput, LecturerRow } from "./types"

/** `PATCH /admin/lecturers/:id` (profile and branches). */
export function useUpdateLecturer() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: LecturerInput & { id: string }) => api<{ lecturer: LecturerRow }>(`/admin/lecturers/${id}`, { method: "PATCH", body: input }).then((r) => r.lecturer),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: lecturerKeys.all }),
  })
}
