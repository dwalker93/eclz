import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { feeExceptionKeys } from "./keys"
import type { CreateFeeExceptionInput, FeeExceptionRow } from "./types"

/** `POST /admin/fee-exceptions`. Every page and the cards are read again afterwards. */
export function useCreateFeeException() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateFeeExceptionInput) =>
      api<{ exception: FeeExceptionRow }>("/admin/fee-exceptions", {
        method: "POST",
        body: input,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: feeExceptionKeys.all }),
  })
}

/** `POST /admin/fee-exceptions/:id/end`: it stops applying on `effectiveTo` (the server's day when left out). The record stays. */
export function useEndFeeException() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, effectiveTo }: { id: string; effectiveTo?: string }) =>
      api<{ exception: FeeExceptionRow }>(`/admin/fee-exceptions/${id}/end`, {
        method: "POST",
        body: effectiveTo ? { effectiveTo } : {},
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: feeExceptionKeys.all }),
  })
}
