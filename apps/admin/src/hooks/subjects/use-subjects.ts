import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { subjectKeys } from "./keys"
import type { SubjectRow } from "./types"

/** `GET /admin/subjects`: the whole catalog by name, with course counts. */
export function useSubjects() {
  return useQuery({
    queryKey: subjectKeys.list(),
    queryFn: ({ signal }) => api<{ subjects: SubjectRow[] }>("/admin/subjects", { signal }).then((r) => r.subjects),
  })
}
