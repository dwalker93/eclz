import { useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { organizationKeys } from "./keys"
import type { OrganizationRow } from "./types"

/**
 * `GET /admin/organization`: the organization's settings, for any signed-in staff member. They change rarely, so a result stays fresh for ten minutes rather than the
 * usual thirty seconds. The settings screen saves through `useUpdateOrganization`, which replaces this cache entry with the saved settings.
 */
export function useOrganization() {
  return useQuery({
    queryKey: organizationKeys.settings(),
    staleTime: 10 * 60_000,
    queryFn: ({ signal }) => api<{ organization: OrganizationRow }>("/admin/organization", { signal }).then((r) => r.organization),
  })
}
