import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { bankKeys } from "./keys"
import { bankListQuery } from "./bank-view"
import type { BankDetail, BankList, BankListParams } from "./types"

/** One page of `GET /admin/question-bank`; the previous page stays on screen while the next loads. */
export function useQuestionBank(params: BankListParams) {
  return useQuery({
    queryKey: bankKeys.list(params),
    queryFn: ({ signal }) => api<BankList>(`/admin/question-bank?${bankListQuery(params)}`, { signal }),
    placeholderData: keepPreviousData,
  })
}

/** `GET /admin/question-bank/:id`: the options and the exams that hold the question. Only read while the sheet or dialog is open. */
export function useQuestionDetail(id: string | null) {
  return useQuery({
    queryKey: bankKeys.detail(id ?? ""),
    queryFn: ({ signal }) => api<BankDetail>(`/admin/question-bank/${id}`, { signal }),
    enabled: id !== null,
    // Read again every time the sheet opens: a kept copy may be older than the row it was opened from.
    staleTime: 0,
  })
}
