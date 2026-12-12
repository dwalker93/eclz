import type { StudentListParams } from "./types"

/**
 * Every query key of the students feature, in one place and from one root, so a query and the code that invalidates it cannot drift apart.
 * Invalidating a level reaches everything under it: `all` is every students query, `lists()` every page of every search, `detail(id)` one student.
 */
export const studentKeys = {
  all: ["students"] as const,
  lists: () => [...studentKeys.all, "list"] as const,
  list: (params: StudentListParams) =>
    [...studentKeys.lists(), params] as const,
  summary: () => [...studentKeys.all, "summary"] as const,
  details: () => [...studentKeys.all, "detail"] as const,
  detail: (id: string) => [...studentKeys.details(), id] as const,
}
