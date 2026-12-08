import { useMutation } from "@tanstack/react-query"

import { api } from "@/lib/api-client"

/**
 * Issues a temporary password (`POST /admin/students/:id/temporary-password`). The password is returned once by the server and cannot be read again from it.
 * React Query keeps the successful result (the password included) in its mutation cache until `gcTime` runs out after the component stops using the mutation;
 * the caller also keeps it in its own state for as long as it is shown. `onMutate` runs the moment a request starts (before the server may have replaced the old password), `onSuccess` gets the new one.
 */
export function useIssueStudentPassword(
  studentId: string,
  options: {
    onMutate?: () => void
    onSuccess?: (password: string) => void
  } = {}
) {
  return useMutation({
    mutationFn: () =>
      api<{ password: string }>(
        `/admin/students/${studentId}/temporary-password`,
        { method: "POST" }
      ),
    onMutate: () => options.onMutate?.(),
    onSuccess: (r) => options.onSuccess?.(r.password),
  })
}
