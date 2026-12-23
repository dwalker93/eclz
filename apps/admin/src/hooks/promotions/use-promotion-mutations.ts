import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api, ApiError, requestHeaders } from "@/lib/api-client"
import { studentKeys } from "../students/keys"
import { promotionKeys } from "./keys"
import type { ConfirmResult, Decision } from "./types"

/** A run changes the list and the open review; a confirmed one also changes students, grades and enrolments, so those refresh too. */
function useRefresh(alsoStudents = false) {
  const queryClient = useQueryClient()
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: promotionKeys.all }), ...(alsoStudents ? [queryClient.invalidateQueries({ queryKey: studentKeys.all })] : [])])
}

/** `POST /admin/promotion/runs`: drafts one item for every active class enrolment. */
export function useCreatePromotionRun() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: (body: { effectiveDate?: string; note?: string }) => api<{ runId: string; effectiveDate: string; students: number; items: number }>("/admin/promotion/runs", { method: "POST", body }),
    onSettled: refresh,
  })
}

/** `PUT /admin/promotion/runs/:id/items/:itemId`. */
export function useUpdatePromotionItem() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ runId, itemId, ...body }: { runId: string; itemId: string; decision: Decision; toCourseId: string | null; note: string | null }) => api(`/admin/promotion/runs/${runId}/items/${itemId}`, { method: "PUT", body }),
    onSettled: refresh,
  })
}

/** `PUT /admin/promotion/runs/:id/effective-date`. */
export function useSetPromotionDate() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ runId, effectiveDate }: { runId: string; effectiveDate: string }) => api(`/admin/promotion/runs/${runId}/effective-date`, { method: "PUT", body: { effectiveDate } }), onSettled: refresh })
}

/** `POST /admin/promotion/runs/:id/discard`: a draft only; it has no other effect. */
export function useDiscardPromotionRun() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (runId: string) => api(`/admin/promotion/runs/${runId}/discard`, { method: "POST" }), onSettled: refresh })
}

/**
 * `POST /admin/promotion/runs/:id/confirm`. A blocked run answers 409 with the flagged items in the body, which `api()` would reduce to a message, so this
 * call reads the response itself: a blocked run is a normal result here (the screen lists the items); any other failure is an `ApiError`.
 */
export async function confirmRun({ runId, expectedRevision }: { runId: string; expectedRevision: number }, fetcher: typeof fetch = fetch): Promise<ConfirmResult> {
  const path = `/admin/promotion/runs/${runId}/confirm`
  let res: Response
  try {
    const init = { method: "POST", body: { expectedRevision } }
    res = await fetcher(`/api/v1${path}`, { method: "POST", credentials: "same-origin", headers: requestHeaders(path, init), body: JSON.stringify(init.body) })
  } catch {
    throw new ApiError(0, "network", "Could not reach the server. Check your connection and try again.")
  }
  const data = (await res.json().catch(() => null)) as (ConfirmResult & { error?: { code?: string; message?: string } }) | null
  if (res.ok && data?.status === "confirmed") return data
  if (res.status === 409 && data?.status === "blocked" && Array.isArray(data.flagged)) return data
  if (res.status === 401 && typeof window !== "undefined") window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname)}`)
  throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? "Something went wrong. Try again.")
}

export function useConfirmPromotionRun() {
  const refresh = useRefresh(true)
  return useMutation({ mutationFn: (input: { runId: string; expectedRevision: number }) => confirmRun(input), onSettled: refresh })
}
