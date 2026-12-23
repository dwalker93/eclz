import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { paymentKeys } from "./keys"
import { paymentListQuery } from "./payment-view"
import type { CashStudent, OpenItems, PaymentDetail, PaymentList, PaymentListParams, PaymentOptions } from "./types"

/** One page of `GET /admin/payments` for a tab, search and filters; the previous page stays on screen while the next loads. */
export function usePayments(params: PaymentListParams) {
  const day = useOrganizationDay().today
  return useQuery({
    queryKey: paymentKeys.list(params, day),
    queryFn: ({ signal }) => api<PaymentList>(`/admin/payments?${paymentListQuery(params)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}

/** `GET /admin/payments/:id`: the allocations, receipts and who acted. Only read while the sheet is open. */
export function usePaymentDetail(id: string | null) {
  return useQuery({
    queryKey: paymentKeys.detail(id ?? ""),
    queryFn: ({ signal }) => api<PaymentDetail>(`/admin/payments/${id}`, { signal }),
    enabled: id !== null,
    // Read again every time the sheet opens: a kept copy may be older than the row it was opened from.
    staleTime: 0,
  })
}

/** `GET /admin/payments/:id/open-items`: what a pending payment can be allocated to, and the split verify would make. */
export function usePaymentOpenItems(id: string | null) {
  return useQuery({
    queryKey: paymentKeys.openItems(id ?? ""),
    queryFn: ({ signal }) => api<OpenItems>(`/admin/payments/${id}/open-items`, { signal }),
    enabled: id !== null,
    // The allocator is a form: a refetch under the user's hands must not change the amounts they typed.
    refetchOnWindowFocus: false,
    staleTime: 0,
    gcTime: 0,
  })
}

/** Methods, bank accounts and branches in the caller's scope for the filters (`verify`) or the cash entry (`cash`). */
export function usePaymentOptions(purpose: "verify" | "cash", enabled = true) {
  return useQuery({
    queryKey: paymentKeys.options(purpose),
    queryFn: ({ signal }) => api<PaymentOptions>(`/admin/payments/options?purpose=${purpose}`, { signal }),
    enabled,
  })
}

/** The cash entry's student picker; asks only for two characters or more. */
export function useCashStudents(term: string) {
  const t = term.trim()
  return useQuery({
    queryKey: paymentKeys.cashStudents(t),
    queryFn: ({ signal }) => api<{ students: CashStudent[] }>(`/admin/payments/cash-students?q=${encodeURIComponent(t)}`, { signal }),
    enabled: t.length >= 2,
    placeholderData: keepPreviousData,
  })
}

/** What a student owes in one branch and the default split of `amount`, for the cash entry. */
export function useCashOpenItems(studentId: string, branchId: string, amount: string) {
  const enabled = studentId !== "" && branchId !== ""
  return useQuery({
    queryKey: paymentKeys.cashOpenItems(studentId, branchId, amount),
    queryFn: ({ signal }) => {
      const qs = new URLSearchParams({ studentId, branchId })
      if (amount) qs.set("amount", amount)
      return api<OpenItems>(`/admin/payments/cash/open-items?${qs}`, { signal })
    },
    enabled,
    refetchOnWindowFocus: false,
    placeholderData: keepPreviousData,
  })
}
