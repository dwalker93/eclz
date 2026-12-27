import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { branchKeys } from "@/hooks/branches/keys"
import { paymentKeys } from "@/hooks/payments/keys"
import { api } from "@/lib/api-client"
import type { PaymentSettings } from "./types"

export const paymentSettingsKey = ["payment-settings"] as const

/** `GET /admin/payment-settings`: the methods, and the bank accounts of the branches the person manages. */
export function usePaymentSettings() {
  return useQuery({ queryKey: paymentSettingsKey, queryFn: ({ signal }) => api<PaymentSettings>("/admin/payment-settings", { signal }) })
}

/**
 * Every write. The payment screens offer these methods and accounts, and the branch list counts the accounts, so all are read again, also after a
 * refusal: what was refused may be something another person has just changed.
 */
export function useSavePaymentSettings() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: ({ path, method, body }: { path: string; method: "POST" | "PATCH"; body: object }) => api(path, { method, body }),
    onSettled: () => Promise.all([paymentSettingsKey, paymentKeys.all, branchKeys.all].map((queryKey) => client.invalidateQueries({ queryKey }))),
  })
}
