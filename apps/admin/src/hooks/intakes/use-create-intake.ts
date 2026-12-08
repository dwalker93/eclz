import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { intakeKeys } from "./keys"
import type { IntakeInput, IntakeRow } from "./types"

/** `POST /admin/intakes` (`courses.manage` in the program's branch). Only a scheduled, draft or active program takes one. */
export function useCreateIntake() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: IntakeInput) => api<{ intake: IntakeRow }>("/admin/intakes", { method: "POST", body: input }).then((r) => r.intake),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: intakeKeys.all }),
  })
}
