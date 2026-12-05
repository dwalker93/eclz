import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { lecturerKeys } from "./keys"
import type { LecturerRow } from "./types"

/** `GET /admin/lecturers`: the lecturers the signed-in staff member may see, by name. */
export function useLecturers() {
  return useQuery({
    queryKey: lecturerKeys.list(),
    queryFn: ({ signal }) => api<{ lecturers: LecturerRow[]; canManage: boolean }>("/admin/lecturers", { signal }),
  })
}
