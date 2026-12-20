import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { studentKeys } from "../students/keys"
import { guardiansKeys } from "./keys"
import type { GuardianChange } from "./types"

/**
 * Saving here changes the register and the open guardian, and the student screens show the same parents, so those refresh too.
 */
function useRefresh() {
  const queryClient = useQueryClient()
  return () => Promise.all([queryClient.invalidateQueries({ queryKey: guardiansKeys.all }), queryClient.invalidateQueries({ queryKey: studentKeys.all })])
}

/** `PATCH /admin/guardians/:id`: name, address, NIC and email; only the changed fields are sent. */
export function useUpdateGuardian() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ id, change }: { id: string; change: GuardianChange }) => api(`/admin/guardians/${id}`, { method: "PATCH", body: change }), onSettled: refresh })
}

/** `POST /admin/guardians/:id/phone`: also moves the parent's login to the new number and ends their sessions. */
export function useChangeGuardianPhone() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ id, phone }: { id: string; phone: string }) => api(`/admin/guardians/${id}/phone`, { method: "POST", body: { phone } }), onSettled: refresh })
}

/** `POST /admin/guardians/:id/reset-password`: the parent signs in again with a new first password. */
export function useResetGuardianPassword() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: string) => api<{ ok: true }>(`/admin/guardians/${id}/reset-password`, { method: "POST" }), onSettled: refresh })
}

/** `DELETE /admin/students/:studentId/guardians/:guardianId`: refused when the student is under the age limit and this is the last guardian. */
export function useUnlinkGuardian() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ studentId, guardianId }: { studentId: string; guardianId: string }) => api(`/admin/students/${studentId}/guardians/${guardianId}`, { method: "DELETE" }), onSettled: refresh })
}
