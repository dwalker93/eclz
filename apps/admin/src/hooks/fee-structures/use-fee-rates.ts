import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { feeStructureKeys } from "./keys"
import type { FeeStructureRow, RateInput } from "./types"

/** `POST /admin/fee-structures/:id/rates`: a new rate from a date of today or later. The rate it replaces ends on that date. */
export function useAddFeeRate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ feeStructureId, ...input }: RateInput & { feeStructureId: string }) =>
      api<{ feeStructure: FeeStructureRow }>(`/admin/fee-structures/${feeStructureId}/rates`, { method: "POST", body: input }).then((r) => r.feeStructure),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feeStructureKeys.all }),
  })
}

/** `PATCH /admin/fee-rates/:id`: ends a rate that applies (give the first day it no longer applies), or removes one that has not started yet (give nothing). */
export function useEndFeeRate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ rateId, effectiveTo }: { rateId: string; effectiveTo?: string }) =>
      api<{ feeStructure: FeeStructureRow }>(`/admin/fee-rates/${rateId}`, { method: "PATCH", body: effectiveTo ? { effectiveTo } : {} }).then((r) => r.feeStructure),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feeStructureKeys.all }),
  })
}
