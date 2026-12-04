import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { courseKeys } from "./keys"
import type { CourseEdit, CourseRow } from "./types"

/** `PATCH /admin/courses/:id` (name, capacity, delivery mode, batch label, status). */
export function useUpdateCourse() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: CourseEdit & { id: string }) => api<{ course: CourseRow }>(`/admin/courses/${id}`, { method: "PATCH", body: input }).then((r) => r.course),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: courseKeys.all }),
  })
}
