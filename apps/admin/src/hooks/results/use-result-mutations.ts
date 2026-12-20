import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { examKeys } from "@/hooks/exams/keys"
import { resultKeys } from "./keys"
import type { EnterMarksInput, OverrideInput } from "./types"

/** Every change to a result reads the roster, its summary, the open result and the exams again. */
function useRefreshResults() {
  const queryClient = useQueryClient()
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: resultKeys.all }), queryClient.invalidateQueries({ queryKey: examKeys.all })])
}

/** `POST /admin/exams/exams/:id/marks`: enters or corrects a paper exam's marks. Resolves to how many were written. */
export function useEnterMarks() {
  const refresh = useRefreshResults()
  return useMutation({
    mutationFn: ({ examId, input }: { examId: string; input: EnterMarksInput }) => api<number>(`/admin/exams/exams/${examId}/marks`, { method: "POST", body: input }),
    onSettled: refresh,
  })
}

/** `POST /admin/exams/exams/:id/override`: changes a released online result. Resolves to the new marks. */
export function useOverrideResult() {
  const refresh = useRefreshResults()
  return useMutation({
    mutationFn: ({ examId, input }: { examId: string; input: OverrideInput }) => api<{ marks: string }>(`/admin/exams/exams/${examId}/override`, { method: "POST", body: input }),
    onSettled: refresh,
  })
}

/** `POST /admin/exams/exams/:id/release`: releases every result of a closed exam. Resolves to how many were released. */
export function useReleaseResults() {
  const refresh = useRefreshResults()
  return useMutation({
    mutationFn: (examId: string) => api<number>(`/admin/exams/exams/${examId}/release`, { method: "POST", body: {} }),
    onSettled: refresh,
  })
}
