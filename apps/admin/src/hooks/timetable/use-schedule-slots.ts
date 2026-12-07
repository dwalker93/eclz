import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { timetableKeys } from "./keys"
import type { SessionRow, SlotRow } from "./types"

/** `GET /admin/schedule-slots`: the weekly slots of the branches the signed-in staff member may see, by day and start time. */
export function useScheduleSlots() {
  return useQuery({
    queryKey: timetableKeys.slots(),
    queryFn: ({ signal }) =>
      api<{ slots: SlotRow[] }>("/admin/schedule-slots", { signal }).then(
        (r) => r.slots
      ),
  })
}

/** `GET /admin/schedule-slots/sessions`: dated sessions, up to 200: from today (soonest first) or before today (latest first). */
export function useScheduleSessions(scope: "upcoming" | "past") {
  return useQuery({
    queryKey: timetableKeys.sessions(scope),
    queryFn: ({ signal }) =>
      api<{ sessions: SessionRow[] }>(
        `/admin/schedule-slots/sessions?scope=${scope}`,
        { signal }
      ).then((r) => r.sessions),
  })
}
