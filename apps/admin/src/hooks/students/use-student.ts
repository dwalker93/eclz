import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "./keys"
import type { StudentDetail } from "./types"

/** One student with the parents and the login, from `GET /admin/students/:id`. */
export function useStudent(studentId: string) {
  return useQuery({
    queryKey: studentKeys.detail(studentId),
    queryFn: ({ signal }) =>
      api<StudentDetail>(`/admin/students/${studentId}`, { signal }),
  })
}
