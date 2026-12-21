import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { promotionKeys } from "./keys"
import { reviewQuery, runsQuery } from "./promotions-view"
import type { ReviewParams, RunRow, RunReview, RunsParams, TargetClass } from "./types"

/** `GET /admin/promotion/runs`: one page of the runs. The previous page stays while the next loads; the screen shows rows only for a settled answer. */
export function usePromotionRuns(params: RunsParams) {
  return useQuery({
    queryKey: promotionKeys.runs(params),
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<{ runs: RunRow[]; total: number }>(`/admin/promotion/runs?${runsQuery(params)}`, { signal }),
  })
}

/** `GET /admin/promotion/runs/:id/review`: one page of one run's items; off while no run is open. */
export function usePromotionReview(params: Omit<ReviewParams, "runId"> & { runId: string | null }) {
  const { runId, ...rest } = params
  return useQuery({
    queryKey: promotionKeys.review({ runId: runId ?? "", ...rest }),
    enabled: runId !== null,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<RunReview>(`/admin/promotion/runs/${runId}/review?${reviewQuery(rest)}`, { signal }),
  })
}

/** `GET .../items/:itemId/targets`: the classes one item may move to; fetched when its picker is open. */
export function usePromotionTargets(runId: string, itemId: string | null) {
  return useQuery({
    queryKey: promotionKeys.targets(runId, itemId ?? ""),
    enabled: itemId !== null,
    queryFn: ({ signal }) => api<{ targets: TargetClass[] }>(`/admin/promotion/runs/${runId}/items/${itemId}/targets`, { signal }),
  })
}
