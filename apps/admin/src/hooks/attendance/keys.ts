import { timetableKeys } from "../timetable/keys"
import type { SessionListParams } from "./types"

/** Every query key of the attendance screen, from one root: invalidating `all` reaches the lists, the options and every roster. */
export const attendanceKeys = {
  all: ["attendance"] as const,
  lists: () => [...attendanceKeys.all, "list"] as const,
  /** The organization's day is part of the key: "today" and a date range mean other days once the day turns. */
  list: (params: SessionListParams, day: string | null) => [...attendanceKeys.lists(), params, day] as const,
  options: () => [...attendanceKeys.all, "options"] as const,
  /** One student's counts for a course (or all) and a range of days; under the root so any mark, scan or cancel refreshes it. */
  student: (studentId: string, courseId: string, from: string, to: string) => [...attendanceKeys.all, "student", studentId, courseId, from, to] as const,
  roster: (sessionId: string) => [...attendanceKeys.all, "roster", sessionId] as const,
}

/** What a change to a session or its marks makes stale: the attendance screen and the timetable's dated sessions, which show each session's status. */
export const attendanceRefreshKeys = () => [attendanceKeys.all, timetableKeys.all] as const
