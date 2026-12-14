import type { CommissionRuleListParams } from "./types"

/** Every query key of the commission rules feature, from one root: invalidating `all` reaches every page and the cards. */
export const commissionRuleKeys = {
  all: ["commission-rules"] as const,
  lists: () => [...commissionRuleKeys.all, "list"] as const,
  list: (params: CommissionRuleListParams) =>
    [...commissionRuleKeys.lists(), params] as const,
  summary: () => [...commissionRuleKeys.all, "summary"] as const,
}
