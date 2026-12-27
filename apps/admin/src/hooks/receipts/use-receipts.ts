import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { receiptListQuery } from "./receipt-view"
import type { Account, ReceiptCheck, ReceiptDetail, ReceiptFilters, ReceiptList } from "./types"

export const receiptKeys = {
  all: ["receipts"] as const,
  list: (f: ReceiptFilters) => ["receipts", "list", f] as const,
  detail: (path: string) => ["receipts", "detail", path] as const,
}

// A payment voided on another screen voids its receipt, so these are read again every time they are shown.
export function useReceiptList(filters: ReceiptFilters, enabled: boolean) {
  return useQuery({
    queryKey: receiptKeys.list(filters),
    queryFn: ({ signal }) => api<ReceiptList>(`/admin/receipts?${receiptListQuery(filters)}`, { signal }),
    placeholderData: keepPreviousData,
    staleTime: 0,
    enabled,
  })
}

/** One receipt, by its API path (by receipt or by payment). */
export function useReceipt(path: string | null) {
  return useQuery({
    queryKey: receiptKeys.detail(path ?? ""),
    queryFn: ({ signal }) => api<ReceiptDetail>(path!, { signal }),
    staleTime: 0,
    enabled: path !== null,
  })
}

/** Checked afresh on every press; a result is never cached. */
export const useCheckReceipt = () =>
  useMutation({ mutationFn: (id: string) => api<ReceiptCheck>(`/admin/receipts/${id}/check`) })

export function useAccount() {
  return useQuery({
    queryKey: ["account"],
    queryFn: ({ signal }) => api<Account>("/admin/account", { signal }),
  })
}
