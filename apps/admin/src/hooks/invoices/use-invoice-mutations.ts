import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { paymentKeys } from "@/hooks/payments/keys"
import { invoiceKeys } from "./keys"
import type { AdjustLineInput, InvoiceRow } from "./types"

/** Both corrections change the register, its counts, the invoice's own page and what a student can be allocated to, so all of them are read again. */
function useRefreshInvoices() {
  const queryClient = useQueryClient()
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: invoiceKeys.all }), queryClient.invalidateQueries({ queryKey: paymentKeys.all })])
}

/** `POST /admin/invoices/:id/lines`: one adjustment or discount, with the reason the audit log keeps. */
export function useAdjustInvoice() {
  const refresh = useRefreshInvoices()
  return useMutation({
    mutationFn: ({ id, line }: { id: string; line: AdjustLineInput }) =>
      api<{ invoice: InvoiceRow; line: { id: string } }>(`/admin/invoices/${id}/lines`, { method: "POST", body: line }),
    onSettled: refresh,
  })
}

/** `POST /admin/invoices/:id/cancel`. */
export function useCancelInvoice() {
  const refresh = useRefreshInvoices()
  return useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api<{ invoice: InvoiceRow }>(`/admin/invoices/${id}/cancel`, { method: "POST", body: { reason } }),
    onSettled: refresh,
  })
}
