import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { examKeys } from "@/hooks/exams/keys"
import { bankKeys } from "./keys"
import type { QuestionInput } from "./types"

/** A saved question changes the register, the open sheet, and what the exams screen's picker and draft exams show. */
function useRefreshBank() {
  const queryClient = useQueryClient()
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: bankKeys.all }), queryClient.invalidateQueries({ queryKey: examKeys.all })])
}

/** `POST /admin/exams/questions`. */
export function useCreateQuestion() {
  const refresh = useRefreshBank()
  return useMutation({
    mutationFn: (input: QuestionInput) => api<{ question: { id: string } }>("/admin/exams/questions", { method: "POST", body: input }),
    onSettled: refresh,
  })
}

/** `PUT /admin/exams/questions/:id`: replaces the text, options, marks and explanation. Published exams keep their frozen copy (G4). */
export function useUpdateQuestion() {
  const refresh = useRefreshBank()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: QuestionInput }) => api<{ question: string }>(`/admin/exams/questions/${id}`, { method: "PUT", body: input }),
    onSettled: refresh,
  })
}
