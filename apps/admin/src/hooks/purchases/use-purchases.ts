import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { purchaseListQuery, STUDENT_SEARCH_MIN } from "./purchase-view"
import type {
  PurchaseDetail,
  PurchaseFilters,
  PurchaseList,
  SaleBody,
  SaleOptions,
  SaleResult,
  SaleStudent,
} from "./types"

export const purchaseKeys = {
  all: ["purchases"] as const,
  list: (f: PurchaseFilters) => ["purchases", "list", f] as const,
  detail: (id: string) => ["purchases", "detail", id] as const,
  options: ["purchases", "options"] as const,
  students: (q: string) => ["purchases", "students", q] as const,
}

export function usePurchaseList(filters: PurchaseFilters, enabled: boolean) {
  return useQuery({
    queryKey: purchaseKeys.list(filters),
    queryFn: ({ signal }) => api<PurchaseList>(`/admin/content/purchases?${purchaseListQuery(filters)}`, { signal }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function usePurchaseDetail(id: string | null) {
  return useQuery({
    queryKey: purchaseKeys.detail(id ?? ""),
    queryFn: ({ signal }) => api<PurchaseDetail>(`/admin/content/purchases/${id}`, { signal }),
    // Read again on every opening: what may be done with it changes as payments are taken elsewhere.
    staleTime: 0,
    enabled: id !== null,
  })
}

export function useSaleOptions() {
  return useQuery({
    queryKey: purchaseKeys.options,
    queryFn: ({ signal }) => api<SaleOptions>("/admin/content/sale-options", { signal }),
  })
}

export function useSaleStudents(search: string) {
  return useQuery({
    queryKey: purchaseKeys.students(search),
    queryFn: ({ signal }) =>
      api<{ students: SaleStudent[] }>(`/admin/content/sale-students?${new URLSearchParams({ q: search })}`, { signal }),
    enabled: search.length >= STUDENT_SEARCH_MIN,
  })
}

/** Every write reads the register, the open purchase and the choices again, whether it worked or not. */
function usePurchaseWrite<I, O>(run: (input: I) => Promise<O>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSettled: () => queryClient.invalidateQueries({ queryKey: purchaseKeys.all }),
  })
}

export const useSell = () =>
  usePurchaseWrite((body: SaleBody) => api<SaleResult>("/admin/content/purchases", { method: "POST", body }))

export const useHandOver = () =>
  usePurchaseWrite((id: string) => api<unknown>(`/admin/content/purchases/${id}/hand-over`, { method: "POST", body: {} }))

export const useCancelPurchase = () =>
  usePurchaseWrite((id: string) => api<unknown>(`/admin/content/purchases/${id}/cancel`, { method: "POST", body: {} }))
