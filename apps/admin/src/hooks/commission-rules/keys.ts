import type { CommissionRuleListParams } from "./types"

/**
 * Every query key of the commission rules feature, from one root: invalidating `all` reaches every page and the cards. The list and the cards also carry the
 * organization's day (null until it is known), because every rule's standing and every count is worked out on that day: when the day moves on, both read again.
 */
export const commissionRuleKeys = {
  all: ["commission-rules"] as const,
  lists: () => [...commissionRuleKeys.all, "list"] as const,
  list: (params: CommissionRuleListParams, day: string | null) =>
    [...commissionRuleKeys.lists(), day, params] as const,
  summary: (day: string | null) =>
    [...commissionRuleKeys.all, "summary", day] as const,
}
