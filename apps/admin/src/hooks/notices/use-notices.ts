import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { listQuery } from "./notice-view"
import type { CreateNoticeInput, NoticeBoard, NoticeChoices, NoticeParams, StudentChoice, UpdateNoticeInput } from "./types"

const root = ["notices"] as const

/** `GET /admin/notices/board`: one page. The previous page stays while the next loads; the screen shows rows only for a settled answer. */
export function useNoticeBoard(params: NoticeParams) {
  return useQuery({
    queryKey: [...root, "board", params] as const,
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<NoticeBoard>(`/admin/notices/board?${listQuery(params)}`, { signal }),
  })
}

/** `GET /admin/notices/choices`: branches, classes, grades, roles and the organization's timezone. */
export function useNoticeChoices() {
  return useQuery({
    queryKey: [...root, "choices"] as const,
    queryFn: ({ signal }) => api<NoticeChoices>("/admin/notices/choices", { signal }),
  })
}

/** `GET /admin/notices/students`: off until two characters are typed. */
export function useNoticeStudents(branchId: string | null, search: string, enabled: boolean) {
  const q = new URLSearchParams({ search, ...(branchId ? { branchId } : {}) })
  return useQuery({
    queryKey: [...root, "students", branchId, search] as const,
    enabled: enabled && search.trim().length >= 2,
    queryFn: ({ signal }) => api<{ students: StudentChoice[] }>(`/admin/notices/students?${q}`, { signal }),
  })
}

/** Writes refresh the board whether they succeed or not: a failed write can mean the row on screen is out of date (removed by someone else). */
function useRefreshBoard() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: [...root, "board"] })
}

export function useCreateNotice() {
  const refresh = useRefreshBoard()
  return useMutation({ mutationFn: (body: CreateNoticeInput) => api("/admin/notices", { method: "POST", body }), onSettled: refresh })
}

export function useUpdateNotice() {
  const refresh = useRefreshBoard()
  return useMutation({ mutationFn: ({ id, body }: { id: string; body: UpdateNoticeInput }) => api(`/admin/notices/${id}`, { method: "PATCH", body }), onSettled: refresh })
}

export function useRemoveNotice() {
  const refresh = useRefreshBoard()
  return useMutation({ mutationFn: (id: string) => api(`/admin/notices/${id}`, { method: "DELETE" }), onSettled: refresh })
}
