import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "./keys"
import type { StudentListParams, StudentRow } from "./types"

export const STUDENT_PAGE_SIZE = 20

/**
 * One page of `GET /admin/students` for a search. Asks for one row more than a page, so the caller can tell whether a next page exists. One cached result per
 * search and page; the previous page stays on screen while the next loads.
 */
export function useStudents({ search, page }: StudentListParams) {
  return useQuery({
    queryKey: studentKeys.list({ search, page }),
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams({
        limit: String(STUDENT_PAGE_SIZE + 1),
        offset: String(page * STUDENT_PAGE_SIZE),
      })
      if (search) qs.set("q", search)
      return api<{ students: StudentRow[] }>(`/admin/students?${qs}`, {
        signal,
      })
    },
    placeholderData: keepPreviousData,
  })
}
