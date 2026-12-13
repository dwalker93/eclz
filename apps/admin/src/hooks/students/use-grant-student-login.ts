import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "./keys"

/** Gives a student without a login an email and/or username (`POST /admin/students/:id/login`), then refreshes that student's details, the lists and the summary (the portal-linked count). */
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
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: studentKeys.detail(studentId),
        }),
        queryClient.invalidateQueries({ queryKey: studentKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: studentKeys.summary() }),
      ])
    },
  })
}
