import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { commissionRuleKeys } from "./keys"
import type {
  CreateCommissionRuleInput,
  CreateCommissionRuleResult,
} from "./types"

/** `POST /admin/commission-rules`. Every page and the cards are read again afterwards. */
export function useCreateCommissionRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateCommissionRuleInput) =>
      api<CreateCommissionRuleResult>("/admin/commission-rules", {
        method: "POST",
        body: input,
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commissionRuleKeys.all }),
  })
}

/** `POST /admin/commission-rules/:id/end`: the rule stops applying on `effectiveTo`. The record stays. */
export function useEndCommissionRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, effectiveTo }: { id: string; effectiveTo: string }) =>
      api<{ rule: { id: string } }>(`/admin/commission-rules/${id}/end`, {
        method: "POST",
        body: { effectiveTo },
      }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commissionRuleKeys.all }),
  })
}

/** `DELETE /admin/commission-rules/:id`: only a rule no earning has used; the server refuses any other and says to end it instead. */
export function useDeleteCommissionRule() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      api<{ ok: true }>(`/admin/commission-rules/${id}`, { method: "DELETE" }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: commissionRuleKeys.all }),
  })
}
