import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "./keys"
import { studentListQuery } from "./student-directory"
import type { StudentList, StudentListParams } from "./types"

export { STUDENT_PAGE_SIZE } from "./student-directory"

/**
 * One page of `GET /admin/students` for a search and its filters, with the total number of matches. One cached result per search, filter set and page; the
 * previous page stays on screen while the next loads.
 */
export function useStudents(params: StudentListParams) {
  return useQuery({
    queryKey: studentKeys.list(params),
    queryFn: ({ signal }) =>
      api<StudentList>(`/admin/students?${studentListQuery(params)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}
