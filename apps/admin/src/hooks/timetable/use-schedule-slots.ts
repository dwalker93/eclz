import { useInfiniteQuery, useQuery } from "@tanstack/react-query"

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

/** Rows in one page of `GET /admin/schedule-slots/sessions` (the server's page size). */
export const SESSIONS_PAGE = 200

/**
 * `GET /admin/schedule-slots/sessions`: dated sessions, 200 a page: from today (soonest first) or before today (latest first). `data` is every page
 * loaded so far, in order; `fetchNextPage` continues after the last row.
 */
export function useScheduleSessions(scope: "upcoming" | "past") {
  return useInfiniteQuery({
    queryKey: timetableKeys.sessions(scope),
    initialPageParam: null as SessionRow | null,
    queryFn: ({ signal, pageParam }) => {
      const after = pageParam
        ? `&afterDate=${pageParam.sessionDate}&afterTime=${encodeURIComponent(pageParam.startsAtExact)}&afterId=${pageParam.id}&afterDay=${pageParam.asOf}`
        : ""
      return api<{ sessions: SessionRow[] }>(
        `/admin/schedule-slots/sessions?scope=${scope}${after}`,
        { signal }
      ).then((r) => r.sessions)
    },
    getNextPageParam: (last) =>
      last.length >= SESSIONS_PAGE
        ? (last[last.length - 1] ?? null)
        : undefined,
    select: (d) => d.pages.flat(),
  })
}
