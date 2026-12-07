import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { feeStructureKeys } from "./keys"
import type { FeeStructureEdit, FeeStructureRow } from "./types"

/** `PATCH /admin/fee-structures/:id`. The billing type and frequency cannot change while active enrolments use the structure. */
export function useUpdateFeeStructure() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: FeeStructureEdit & { id: string }) =>
      api<{ feeStructure: FeeStructureRow }>(`/admin/fee-structures/${id}`, { method: "PATCH", body: input }).then((r) => r.feeStructure),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feeStructureKeys.all }),
  })
}
