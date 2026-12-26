import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { api } from "@/lib/api-client"
import { payoutListQuery } from "./payout-view"
import type {
  CreatePayoutBody,
  CreatePayoutResult,
  PayoutBalance,
  PayoutDetail,
  PayoutListParams,
  PayoutPreview,
  PayoutRegister,
} from "./types"

export const payoutKeys = {
  all: ["payouts"] as const,
  list: (p: PayoutListParams, today: string | null) => ["payouts", "list", p, today] as const,
  balances: (today: string | null) => ["payouts", "balances", today] as const,
  detail: (id: string) => ["payouts", "detail", id] as const,
  preview: (lecturerId: string, periodEnd: string) => ["payouts", "preview", lecturerId, periodEnd] as const,
}

export function usePayoutRegister(params: PayoutListParams, enabled: boolean) {
  const { today } = useOrganizationDay()
  return useQuery({
    queryKey: payoutKeys.list(params, today),
    queryFn: ({ signal }) => api<PayoutRegister>(`/admin/payouts?${payoutListQuery(params)}`, { signal }),
    placeholderData: keepPreviousData,
    enabled,
  })
}

export function usePayoutBalances() {
  const { today } = useOrganizationDay()
  return useQuery({
    queryKey: payoutKeys.balances(today),
    queryFn: ({ signal }) => api<{ balances: PayoutBalance[] }>("/admin/payouts/balances", { signal }),
  })
}

export function usePayoutDetail(id: string | null) {
  return useQuery({
    queryKey: payoutKeys.detail(id ?? ""),
    queryFn: ({ signal }) => api<PayoutDetail>(`/admin/payouts/${id}`, { signal }),
    enabled: id !== null,
  })
}

/** What a payout would hold now. Never kept: a payment verified or voided since would change it. */
export function usePayoutPreview(lecturerId: string, periodEnd: string, enabled: boolean) {
  return useQuery({
    queryKey: payoutKeys.preview(lecturerId, periodEnd),
    queryFn: ({ signal }) =>
      api<PayoutPreview>(`/admin/payouts/preview?${new URLSearchParams({ lecturerId, periodEnd })}`, { signal }),
    enabled,
    staleTime: 0,
    gcTime: 0,
  })
}

/** Every write reads the register, the balances and the open payout again, whether it worked or not. */
function usePayoutWrite<I, O>(run: (input: I) => Promise<O>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: run,
    onSettled: () => queryClient.invalidateQueries({ queryKey: payoutKeys.all }),
  })
}

export const useCreatePayout = () =>
  usePayoutWrite((body: CreatePayoutBody) => api<CreatePayoutResult>("/admin/payouts", { method: "POST", body }))

export const useRefreshPayout = () =>
  usePayoutWrite((id: string) =>
    api<{ pulledReversals: number }>(`/admin/payouts/${id}/refresh`, { method: "POST" }),
  )

export const useApprovePayout = () =>
  usePayoutWrite(({ id, expectedNet }: { id: string; expectedNet: string }) =>
    api<{ payout: { netPayable: string }; pulledReversals: number }>(`/admin/payouts/${id}/approve`, {
      method: "POST",
      body: { expectedNet },
    }),
  )

export const useMarkPayoutPaid = () =>
  usePayoutWrite(({ id, ...body }: { id: string; paymentReference: string; paidOn: string; proofFileId?: string }) =>
    api<unknown>(`/admin/payouts/${id}/paid`, { method: "POST", body }),
  )

/** A discarded draft no longer exists, so its own detail is left out of the reading again (it would only answer "not found"). */
export function useDiscardPayout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: string; reason?: string }) =>
      api<unknown>(`/admin/payouts/${id}/discard`, { method: "POST", body }),
    onSettled: (_data, error, { id }) =>
      queryClient.invalidateQueries({
        queryKey: payoutKeys.all,
        predicate: (q) => error !== null || !(q.queryKey[1] === "detail" && q.queryKey[2] === id),
      }),
  })
}
