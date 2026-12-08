import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { intakeKeys } from "./keys"
import type { IntakeEdit, IntakeRow } from "./types"

/** `PATCH /admin/intakes/:id` (name, dates, capacity, status). Capacity cannot drop below the intake's active enrolments. */
export function useUpdateIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: IntakeEdit & { id: string }) => api<{ intake: IntakeRow }>(`/admin/intakes/${id}`, { method: "PATCH", body: input }).then((r) => r.intake),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: intakeKeys.all }),
  })
}
