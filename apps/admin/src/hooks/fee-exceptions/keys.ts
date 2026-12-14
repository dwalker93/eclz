import type { FeeExceptionListParams } from "./types"

/**
 * Every query key of the fee exceptions feature, from one root: invalidating `all` reaches every page and the cards. The list and the cards also carry the
 * organization's day (null until it is known), because the standing of every exception and every card count is worked out on that day: when the day moves
 * on, both read again.
 */
export const feeExceptionKeys = {
  all: ["fee-exceptions"] as const,
  lists: () => [...feeExceptionKeys.all, "list"] as const,
  list: (params: FeeExceptionListParams, day: string | null) =>
    [...feeExceptionKeys.lists(), day, params] as const,
  /** The add form's lookups: students by search term, and one student's enrolments. They sit under the root, so a saved exception refreshes them too. */
  pickStudents: (term: string) => [...feeExceptionKeys.all, "pick-students", term] as const,
  pickEnrollments: (studentId: string) => [...feeExceptionKeys.all, "pick-enrollments", studentId] as const,
  summary: (day: string | null) => [...feeExceptionKeys.all, "summary", day] as const,
}
