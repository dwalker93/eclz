import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { guardiansKeys } from "./keys"
import { guardiansQuery } from "./guardians-view"
import type { GuardianDetail, GuardianRow, GuardiansParams } from "./types"

/** `GET /admin/guardians`: one page of the register. The previous page stays on screen while the next loads, and the screen shows rows only for a settled answer. */
export function useGuardians(params: GuardiansParams) {
  return useQuery({
    queryKey: guardiansKeys.list(params),
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<{ guardians: GuardianRow[]; total: number }>(`/admin/guardians?${guardiansQuery(params)}`, { signal }),
  })
}

/** `GET /admin/guardians/:id`: one guardian in full (NIC and email included); off while none is open. */
export function useGuardianDetail(id: string | null) {
  return useQuery({
    queryKey: guardiansKeys.detail(id ?? ""),
    enabled: id !== null,
    queryFn: ({ signal }) => api<GuardianDetail>(`/admin/guardians/${id}`, { signal }),
  })
}
