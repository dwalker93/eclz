import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { feeStructureKeys } from "./keys"
import type { FeeStructureInput, FeeStructureRow } from "./types"

/** `POST /admin/fee-structures` (`fees.manage` in the course's branch): the structure, its first rate and, for a package, its installment plans. */
export function useCreateFeeStructure() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: FeeStructureInput) => api<{ feeStructure: FeeStructureRow }>("/admin/fee-structures", { method: "POST", body: input }).then((r) => r.feeStructure),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feeStructureKeys.all }),
  })
}
