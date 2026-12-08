import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { intakeKeys } from "./keys"
import type { IntakeRow } from "./types"

/** `GET /admin/intakes`: the intakes of the programs in the branches the signed-in staff member may see, newest start first. */
export function useIntakes() {
  return useQuery({
    queryKey: intakeKeys.list(),
    queryFn: ({ signal }) => api<{ intakes: IntakeRow[] }>("/admin/intakes", { signal }).then((r) => r.intakes),
  })
}
