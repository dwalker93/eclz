import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { feeStructureKeys } from "./keys"
import type { FeeStructureRow } from "./types"

/** `GET /admin/fee-structures`: the course fee structures of the branches the signed-in staff member may see, with rates and installment plans. */
export function useFeeStructures() {
  return useQuery({
    queryKey: feeStructureKeys.list(),
    queryFn: ({ signal }) => api<{ feeStructures: FeeStructureRow[] }>("/admin/fee-structures", { signal }).then((r) => r.feeStructures),
  })
}
