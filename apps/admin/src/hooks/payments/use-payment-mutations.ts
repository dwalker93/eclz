import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { invoiceKeys } from "@/hooks/invoices/keys"
import { paymentKeys } from "./keys"
import type { AllocationLine, CashPaymentInput } from "./types"

/**
 * Every action changes the register, its counts and the payment's own pages, and a verified or voided payment moves what an invoice has paid and its
 * standing, so the invoice lists and pages are read again too.
 */
function useRefreshPayments() {
  const queryClient = useQueryClient()
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: paymentKeys.all }), queryClient.invalidateQueries({ queryKey: invoiceKeys.all })])
}

/** `POST /admin/payments/:id/verify` with the lines the person saw; the server checks them again (E4, E5) and answers with the receipt number. */
export function useVerifyPayment() {
  const refresh = useRefreshPayments()
  return useMutation({
    mutationFn: ({ id, allocations }: { id: string; allocations: AllocationLine[] }) =>
      api<{ payment: { id: string }; receiptNo: string }>(`/admin/payments/${id}/verify`, { method: "POST", body: { allocations } }),
    onSettled: refresh,
  })
}

/** `POST /admin/payments/:id/reject`. */
export function useRejectPayment() {
  const refresh = useRefreshPayments()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api<{ payment: { id: string } }>(`/admin/payments/${id}/reject`, { method: "POST", body: { reason } }),
    onSettled: refresh,
  })
}

/** `POST /admin/payments/:id/void`. */
export function useVoidPayment() {
  const refresh = useRefreshPayments()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) => api<{ ok: true }>(`/admin/payments/${id}/void`, { method: "POST", body: { reason } }),
    onSettled: refresh,
  })
}

/** `POST /admin/payments/cash`: records the cash and verifies it in one step; answers with the receipt number. */
export function useRecordCash() {
  const refresh = useRefreshPayments()
  return useMutation({
    mutationFn: (input: CashPaymentInput) => api<{ payment: { id: string }; receiptNo: string; status?: string }>("/admin/payments/cash", { method: "POST", body: input }),
    onSettled: refresh,
  })
}
