import { useMutation, useQueryClient } from "@tanstack/react-query"

import { courseKeys } from "@/hooks/courses/keys"
import { feeExceptionKeys } from "@/hooks/fee-exceptions/keys"
import { feeStructureKeys } from "@/hooks/fee-structures/keys"
import { intakeKeys } from "@/hooks/intakes/keys"
import { studentKeys } from "@/hooks/students/keys"
import { api } from "@/lib/api-client"
import { enrollmentKeys } from "./keys"
import type { EnrollInput, EnrollResult } from "./types"

/** An enrolment changes the seat counts of courses and intakes and the active-enrolment counts of fee options, so those lists are refreshed too. The student directory shows each student's active enrolments, so its lists refresh as well. */
export const keysToRefreshAfterChange = () =>
  [
    enrollmentKeys.all,
    courseKeys.all,
    intakeKeys.all,
    feeStructureKeys.all,
    studentKeys.lists(),
    // The add-exception form offers only students and enrolments that are active now.
    feeExceptionKeys.pickStudentsAll(),
    feeExceptionKeys.pickEnrollmentsAll(),
  ] as const

function useRefreshAfterChange() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all(
      keysToRefreshAfterChange().map((queryKey) =>
        queryClient.invalidateQueries({ queryKey })
      )
    )
}

/** `POST /admin/enrollments`: enrols a student. A one-time package also makes its invoice in the same step; a missing rate refuses the whole enrolment. */
export function useEnroll() {
  const queryClient = useQueryClient()
  const refresh = useRefreshAfterChange()
  return useMutation({
    mutationFn: (input: EnrollInput) =>
      api<EnrollResult>("/admin/enrollments", { method: "POST", body: input }),
    onSuccess: (_result, input) =>
      Promise.all([
        refresh(),
        queryClient.invalidateQueries({
          queryKey: studentKeys.detail(input.studentId),
        }),
      ]),
  })
}

/** `POST /admin/enrollments/:id/drop`: ends the enrolment today. Invoices and history stay. A reason is required. */
export function useDropEnrollment() {
  const refresh = useRefreshAfterChange()
  return useMutation({
    mutationFn: ({
      enrollmentId,
      reason,
    }: {
      enrollmentId: string
      reason: string
    }) =>
      api<{ enrollment: { id: string } }>(
        `/admin/enrollments/${enrollmentId}/drop`,
        { method: "POST", body: { reason } }
      ),
    onSuccess: refresh,
  })
}
