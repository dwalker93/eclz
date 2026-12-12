import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "./keys"
import type { StudentSummary } from "./types"

/** `GET /admin/students/summary`: the directory's cards, counted over every student the staff member may see. */
export function useStudentSummary() {
  return useQuery({
    queryKey: studentKeys.summary(),
    queryFn: ({ signal }) =>
      api<StudentSummary>("/admin/students/summary", { signal }),
  })
}
