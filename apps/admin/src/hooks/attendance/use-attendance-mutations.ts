import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { attendanceRefreshKeys } from "./keys"
import { acceptedEntries, sendInBatches } from "./mark-batches"
import type { CreateSessionInput, MarkEntry, MarkResult, QrResult } from "./types"

/** Every action changes the list, its counts and the roster, so all of them are read again. */
function useRefreshAttendance() {
  const queryClient = useQueryClient()
  return () => Promise.all(attendanceRefreshKeys().map((queryKey) => queryClient.invalidateQueries({ queryKey })))
}

export function useCreateSession() {
  const refresh = useRefreshAttendance()
  return useMutation({
    mutationFn: (input: CreateSessionInput) => api<{ session: { id: string } }>("/admin/attendance/sessions", { method: "POST", body: input }),
    onSettled: refresh,
  })
}

export function useCancelSession() {
  const refresh = useRefreshAttendance()
  return useMutation({
    mutationFn: (id: string) => api<{ session: { id: string } }>(`/admin/attendance/sessions/${id}/cancel`, { method: "POST", body: {} }),
    onSettled: refresh,
  })
}

export function useMarkAttendance() {
  const refresh = useRefreshAttendance()
  return useMutation({
    mutationFn: ({ id, entries }: { id: string; entries: MarkEntry[]; onAccepted?: (accepted: MarkEntry[]) => void }) =>
      sendInBatches(entries, (batch) => api<MarkResult>(`/admin/attendance/sessions/${id}/mark`, { method: "POST", body: { entries: batch } })),
    // Told here, before `onSettled` reads the roster again, which the screen can merge the refreshed roster with what was just saved.
    onSuccess: (_result, { entries, onAccepted }) => onAccepted?.(acceptedEntries(entries)),
    onError: (error, { entries, onAccepted }) => {
      const accepted = acceptedEntries(entries, error)
      if (accepted.length > 0) onAccepted?.(accepted)
    },
    onSettled: refresh,
  })
}

export function useMarkRemainingAbsent() {
  const refresh = useRefreshAttendance()
  return useMutation({
    mutationFn: (id: string) => api<MarkResult>(`/admin/attendance/sessions/${id}/mark-remaining-absent`, { method: "POST", body: {} }),
    onSettled: refresh,
  })
}

export function useScanQr() {
  const refresh = useRefreshAttendance()
  return useMutation({
    mutationFn: ({ id, qrToken, late }: { id: string; qrToken: string; late: boolean }) =>
      api<QrResult>(`/admin/attendance/sessions/${id}/qr`, { method: "POST", body: { qrToken, late } }),
    onSettled: refresh,
  })
}
