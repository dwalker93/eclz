import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "./keys"

/** Gives a student without a login an email and/or username (`POST /admin/students/:id/login`), then refreshes that student's details. */
export function useGrantStudentLogin(
  studentId: string,
  options: { onSuccess?: () => void } = {}
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (login: { email?: string; username?: string }) =>
      api(`/admin/students/${studentId}/login`, {
        method: "POST",
        body: login,
      }),
    onSuccess: async () => {
      options.onSuccess?.()
      await queryClient.invalidateQueries({
        queryKey: studentKeys.detail(studentId),
      })
    },
  })
}
