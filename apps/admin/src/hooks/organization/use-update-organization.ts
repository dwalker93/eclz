import { useMutation, useQueryClient } from "@tanstack/react-query"

import { studentKeys } from "@/hooks/students/keys"
import { api } from "@/lib/api-client"
import { organizationKeys } from "./keys"
import type { OrganizationRow } from "./types"

/**
 * `PATCH /admin/organization`: saves the changed settings. `expected` holds the values the form started from for those fields; the server refuses the save
 * (409) when one of them has moved. The answer is the saved settings, which replace the cached ones at once, so the organization's day label and every
 * screen that reads the settings follow without a refetch. The student count cards depend on the guardian age, so they are refreshed too.
 */
export function useUpdateOrganization() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: { changes: Record<string, unknown>; expected: Record<string, unknown> }) =>
      api<{ organization: OrganizationRow }>("/admin/organization", { method: "PATCH", body }).then((r) => r.organization),
    onSuccess: async (organization) => {
      // A read already on its way could answer with the settings from before this save and overwrite them; stop it first.
      await queryClient.cancelQueries({ queryKey: organizationKeys.settings() })
      queryClient.setQueryData(organizationKeys.settings(), organization)
      return queryClient.invalidateQueries({ queryKey: studentKeys.summary() })
    },
  })
}
