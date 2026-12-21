import type { ReviewParams, RunsParams } from "./types"

/** Every query key of the Promotions screen, from one root. */
export const promotionKeys = {
  all: ["promotions"] as const,
  runs: (params: RunsParams) => [...promotionKeys.all, "runs", params] as const,
  review: (params: ReviewParams) => [...promotionKeys.all, "review", params] as const,
  targets: (runId: string, itemId: string) => [...promotionKeys.all, "targets", runId, itemId] as const,
}
