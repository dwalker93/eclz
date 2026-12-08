import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { feeStructureKeys } from "./keys"
import type { FeeStructureRow, InstallmentEdit, InstallmentInput } from "./types"

/** `POST /admin/fee-structures/:id/installment-options`: an installment plan for a one-time package. */
export function useAddInstallmentOption() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ feeStructureId, ...input }: InstallmentInput & { feeStructureId: string }) =>
      api<{ feeStructure: FeeStructureRow }>(`/admin/fee-structures/${feeStructureId}/installment-options`, { method: "POST", body: input }).then((r) => r.feeStructure),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feeStructureKeys.all }),
  })
}

/** `PATCH /admin/installment-options/:id`: changes a plan or switches it off. Invoices already issued keep their schedule. */
export function useUpdateInstallmentOption() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...input }: InstallmentEdit & { id: string }) =>
      api<{ feeStructure: FeeStructureRow }>(`/admin/installment-options/${id}`, { method: "PATCH", body: input }).then((r) => r.feeStructure),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: feeStructureKeys.all }),
  })
}
