import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { bankKeys } from "@/hooks/question-bank/keys"
import { resultKeys } from "@/hooks/results/keys"
import { examKeys } from "./keys"
import type { CreateExamInput, ExamRow, SetQuestionsInput } from "./types"

/** Every authoring change reads the register, its counts and the open exam again. */
function useRefreshExams() {
  const queryClient = useQueryClient()
  // Closing or publishing also changes what the Results screen shows (its exam picker and release button), and which exams hold a question and how many
  // (a draft's questions, and a published exam's frozen copy), which the question bank shows.
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: examKeys.all }),
      queryClient.invalidateQueries({ queryKey: resultKeys.all }),
      queryClient.invalidateQueries({ queryKey: bankKeys.all }),
    ])
}

/** What publishing answers: the routes wrap the service's own result (`{ exam, notifications }`) in `{ exam }`. */
export type PublishResult = { exam: ExamRow; notifications: number }
/** What closing answers, wrapped the same way. */
export type CloseResult = { exam: ExamRow; expired: number }
/** The service's result inside the `{ exam }` envelope the routes add, so a caller reads `notifications` and `expired` where they are. */
export const unwrapExam = <T,>(envelope: { exam: T }): T => envelope.exam

/** `POST /admin/exams/exams`: a draft exam. */
export function useCreateExam() {
  const refresh = useRefreshExams()
  return useMutation({
    mutationFn: (input: CreateExamInput) => api<{ exam: { id: string; title: string } }>("/admin/exams/exams", { method: "POST", body: input }),
    onSettled: refresh,
  })
}

/** `PUT /admin/exams/exams/:id/questions`: replaces a draft's questions, in order. */
export function useSetExamQuestions() {
  const refresh = useRefreshExams()
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: SetQuestionsInput }) => api<number>(`/admin/exams/exams/${id}/questions`, { method: "PUT", body: input }),
    onSettled: refresh,
  })
}

/** `POST /admin/exams/exams/:id/publish`: freezes the questions and tells the enrolled students. */
export function usePublishExam() {
  const refresh = useRefreshExams()
  return useMutation({
    mutationFn: async (id: string) => unwrapExam(await api<{ exam: PublishResult }>(`/admin/exams/exams/${id}/publish`, { method: "POST", body: {} })),
    onSettled: refresh,
  })
}

/** `POST /admin/exams/exams/:id/close`: ends the exam and any attempt still running. */
export function useCloseExam() {
  const refresh = useRefreshExams()
  return useMutation({
    mutationFn: async (id: string) => unwrapExam(await api<{ exam: CloseResult }>(`/admin/exams/exams/${id}/close`, { method: "POST", body: {} })),
    onSettled: refresh,
  })
}
