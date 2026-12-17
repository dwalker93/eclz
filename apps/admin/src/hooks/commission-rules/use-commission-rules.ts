import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { api } from "@/lib/api-client"
import { commissionRuleKeys } from "./keys"
import { commissionRuleListQuery } from "./commission-rule-view"
import type {
  CommissionRuleList,
  CommissionRuleListParams,
  CommissionRuleSummary,
} from "./types"

/** One page of `GET /admin/commission-rules` for a tab, search and filters; the previous page stays on screen while the next loads. */
export function useCommissionRules(params: CommissionRuleListParams) {
  const { today } = useOrganizationDay()
  return useQuery({
    queryKey: commissionRuleKeys.list(params, today),
    queryFn: ({ signal }) =>
      api<CommissionRuleList>(
        `/admin/commission-rules?${commissionRuleListQuery(params)}`,
        { signal }
      ),
    placeholderData: keepPreviousData,
  })
}

/** `GET /admin/commission-rules/summary`: the cards and the tab counts. */
export function useCommissionRuleSummary() {
  const { today } = useOrganizationDay()
  return useQuery({
    queryKey: commissionRuleKeys.summary(today),
    queryFn: ({ signal }) =>
      api<CommissionRuleSummary>("/admin/commission-rules/summary", { signal }),
  })
}
