import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { attendanceKeys } from "./keys"
import { sessionListQuery } from "./attendance-view"
import { studentAttendanceQuery, type StudentAttendance } from "./student-attendance"
import type { Roster, SessionList, SessionListParams, SessionOptions } from "./types"

/** One page of `GET /admin/attendance/sessions`; the previous page stays on screen while the next loads. */
export function useAttendanceSessions(params: SessionListParams) {
  const day = useOrganizationDay().today
  return useQuery({
    queryKey: attendanceKeys.list(params, day),
    queryFn: ({ signal }) => api<SessionList>(`/admin/attendance/sessions?${sessionListQuery(params)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}

/** Branches and courses for the filters, and which courses a session can be created for. */
export function useAttendanceOptions() {
  return useQuery({
    queryKey: attendanceKeys.options(),
    queryFn: ({ signal }) => api<SessionOptions>("/admin/attendance/options", { signal }),
  })
}

/** The roster of one session. It is a form once open: a refetch under the user's hands must not reset what they picked. */
export function useSessionRoster(sessionId: string | null) {
  return useQuery({
    queryKey: attendanceKeys.roster(sessionId ?? ""),
    queryFn: ({ signal }) => api<Roster>(`/admin/attendance/sessions/${sessionId}/roster`, { signal }),
    enabled: sessionId !== null,
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  })
}

/** One student's counts for a course (or every course when `courseId` is empty) over a range of days, from `GET /admin/students/:id/attendance`. */
export function useStudentAttendance(studentId: string, courseId: string, from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: attendanceKeys.student(studentId, courseId, from, to),
    queryFn: ({ signal }) => api<StudentAttendance>(`/admin/students/${studentId}/attendance?${studentAttendanceQuery({ courseId, from, to })}`, { signal }),
    enabled,
    placeholderData: keepPreviousData,
  })
}
