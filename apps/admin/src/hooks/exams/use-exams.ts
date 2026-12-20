import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { useOrganizationDay } from "@/hooks/organization/use-organization-day"
import { examKeys } from "./keys"
import { QUESTION_PAGE_SIZE, examListQuery, questionListQuery } from "./exam-view"
import type { BankQuestionList, ExamDetail, ExamList, ExamListParams } from "./types"

/** One page of `GET /admin/exams` for a tab, search and filters; the previous page stays on screen while the next loads. */
export function useExams(params: ExamListParams) {
  const day = useOrganizationDay().today
  return useQuery({
    queryKey: examKeys.list(params, day),
    queryFn: ({ signal }) => api<ExamList>(`/admin/exams?${examListQuery(params)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}

/** `GET /admin/exams/:id`: settings, questions and the attempt and result summaries. Only read while the sheet is open. */
export function useExamDetail(id: string | null) {
  return useQuery({
    queryKey: examKeys.detail(id ?? ""),
    queryFn: ({ signal }) => api<ExamDetail>(`/admin/exams/${id}`, { signal }),
    enabled: id !== null,
  })
}

/** `GET /admin/questions`: one lecturer's questions, for the picker. Read only while a lecturer is chosen. */
export function useBankQuestions(lecturerId: string | null, search: string, page: number) {
  return useQuery({
    queryKey: examKeys.questions(lecturerId ?? "", search, page),
    queryFn: ({ signal }) => api<BankQuestionList>(`/admin/questions?${questionListQuery(lecturerId ?? "", search, page)}`, { signal }),
    enabled: lecturerId !== null && lecturerId !== "",
    placeholderData: keepPreviousData,
  })
}
