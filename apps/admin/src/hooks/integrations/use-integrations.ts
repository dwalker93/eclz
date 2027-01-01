import { useMutation, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import type { IntegrationStatus } from "./integration-view"

export const integrationKey = ["integrations"] as const

export function useIntegrations() {
  return useQuery({ queryKey: integrationKey, queryFn: ({ signal }) => api<IntegrationStatus>("/admin/integrations", { signal }) })
}

export function useTestStorage() {
  return useMutation({ mutationFn: () => api<{ ok: boolean; problem: string | null }>("/admin/integrations/storage/test", { method: "POST", body: {} }) })
}
