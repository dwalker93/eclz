import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { invoiceKeys } from "./keys"
import { invoiceListQuery } from "./invoice-view"
import type { InvoiceDetail, InvoiceList, InvoiceListParams } from "./types"

/** One page of `GET /admin/invoices` for a tab, search and filters; the previous page stays on screen while the next loads. */
export function useInvoices(params: InvoiceListParams) {
  const day = useOrganizationDay().today
  return useQuery({
    queryKey: invoiceKeys.list(params, day),
    queryFn: ({ signal }) => api<InvoiceList>(`/admin/invoices?${invoiceListQuery(params)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}

/** `GET /admin/invoices/:id`: the items, installments and payments. Only read while the sheet is open. */
export function useInvoiceDetail(id: string | null) {
  return useQuery({
    queryKey: invoiceKeys.detail(id ?? ""),
    queryFn: ({ signal }) => api<InvoiceDetail>(`/admin/invoices/${id}`, { signal }),
    enabled: id !== null,
  })
}
