import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { courseKeys } from "./keys"
import type { CourseRow } from "./types"

/** `GET /admin/courses`: the courses of the branches the signed-in staff member may see, by name. */
export function useCourses() {
  return useQuery({
    queryKey: courseKeys.list(),
    queryFn: ({ signal }) => api<{ courses: CourseRow[] }>("/admin/courses", { signal }).then((r) => r.courses),
  })
}
