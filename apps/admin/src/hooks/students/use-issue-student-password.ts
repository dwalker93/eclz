import { useMutation } from "@tanstack/react-query"

import { api } from "@/lib/api-client"

/**
 * Issues a temporary password (`POST /admin/students/:id/temporary-password`). The password is returned once and is not cached anywhere: the caller keeps it
 * in its own state. `onMutate` runs the moment a request starts (before the server may have replaced the old password), `onSuccess` gets the new one.
 */
export function useIssueStudentPassword(studentId: string, options: { onMutate?: () => void; onSuccess?: (password: string) => void } = {}) {
  return useMutation({
    mutationFn: () => api<{ password: string }>(`/admin/students/${studentId}/temporary-password`, { method: "POST" }),
    onMutate: () => options.onMutate?.(),
    onSuccess: (r) => options.onSuccess?.(r.password),
  })
}
