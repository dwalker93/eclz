import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { lecturerKeys } from "./keys"
import type { LecturerRow } from "./types"

export type LecturerLogin = { email: string | null; username: string | null; hasPassword: boolean }

const loginKey = (id: string) => [...lecturerKeys.all, "login", id] as const

/** `GET /admin/lecturers/:id/login`: how this lecturer signs in, or null when they have no login. */
export function useLecturerLogin(id: string) {
  return useQuery({
    queryKey: loginKey(id),
    queryFn: ({ signal }) => api<{ login: LecturerLogin | null }>(`/admin/lecturers/${id}/login`, { signal }).then((r) => r.login),
  })
}

export function useGrantLecturerLogin(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { email?: string; username?: string }) => api(`/admin/lecturers/${id}/login`, { method: "POST", body: input }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: lecturerKeys.all }),
  })
}

/** The password comes back once and cannot be read again. */
export function useIssueLecturerPassword(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => api<{ password: string }>(`/admin/lecturers/${id}/temporary-password`, { method: "POST" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: loginKey(id) }),
  })
}

export function useSetLecturerPortal(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (enabled: boolean) => api<{ enabled: boolean }>(`/admin/lecturers/${id}/portal`, { method: "POST", body: { enabled } }),
    onSuccess: ({ enabled }) => {
      // What the server confirmed shows at once, and stays right if the list cannot be read again.
      queryClient.setQueryData<{ lecturers: LecturerRow[]; canManage: boolean }>(lecturerKeys.list(), (old) =>
        old ? { ...old, lecturers: old.lecturers.map((l) => (l.id === id ? { ...l, portalEnabled: enabled } : l)) } : old
      )
      return queryClient.invalidateQueries({ queryKey: lecturerKeys.all })
    },
  })
}
