import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { ExamList } from "@/hooks/exams/types"
import { resultKeys } from "./keys"
import { examPickerQuery, rosterQuery } from "./results-view"
import type { ResultDetail, Roster, RosterParams } from "./types"

/** `GET /admin/exams?started=true`: the published and closed exams, for the picker. */
export function useResultExams(search: string) {
  return useQuery({
    queryKey: resultKeys.exams(search.trim()),
    queryFn: ({ signal }) => api<ExamList>(`/admin/exams?${examPickerQuery(search)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}

/** One page of `GET /admin/exam-results/:examId`; read only while an exam is chosen. The previous page stays on screen while the next loads. */
export function useRoster(params: RosterParams | null) {
  return useQuery({
    queryKey: resultKeys.roster(params ?? { examId: "", page: 0, search: "", courseId: "", branchId: "", state: "", source: "" }),
    queryFn: ({ signal }) => api<Roster>(`/admin/exam-results/${params!.examId}?${rosterQuery(params!)}`, { signal }),
    enabled: params !== null,
    placeholderData: keepPreviousData,
  })
}

/** `GET /admin/exam-results/:examId/students/:studentId`. Only read while the sheet is open. */
export function useResultDetail(examId: string | null, studentId: string | null) {
  return useQuery({
    queryKey: resultKeys.detail(examId ?? "", studentId ?? ""),
    queryFn: ({ signal }) => api<ResultDetail>(`/admin/exam-results/${examId}/students/${studentId}`, { signal }),
    enabled: examId !== null && studentId !== null,
    // Read again every time the sheet opens: a kept copy may be older than the row it was opened from.
    staleTime: 0,
  })
}
