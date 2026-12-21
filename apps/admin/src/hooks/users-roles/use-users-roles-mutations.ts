import { useMutation, useQueryClient } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { usersRolesKeys } from "./keys"
import type { AssignInput, NewRoleInput, RoleChangeInput, UserStatus } from "./types"

/** Anything saved here changes the register, the open user, the roles with their holders, and the catalogue's role lists. */
function useRefresh() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: usersRolesKeys.all })
}

/** `POST /admin/roles/assign`: gives a role for one branch or all branches. Giving it twice changes nothing. */
export function useAssignRole() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (input: AssignInput) => api<{ id: string; created: boolean }>("/admin/roles/assign", { method: "POST", body: input }), onSettled: refresh })
}

/** `POST /admin/roles/revoke`. The last root administrator cannot be removed (A7). */
export function useRevokeRole() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (input: AssignInput) => api<{ revoked: boolean }>("/admin/roles/revoke", { method: "POST", body: input }), onSettled: refresh })
}

/** `POST /admin/users/:id/status`: disables or enables a user. Disabling ends every session; your own account and the last root administrator are refused. */
export function useSetUserStatus() {
  const refresh = useRefresh()
  return useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: UserStatus; reason?: string }) => api<{ id: string; status: UserStatus }>(`/admin/users/${id}/status`, { method: "POST", body: { status, ...(reason ? { reason } : {}) } }),
    onSettled: refresh,
  })
}

/** `POST /admin/users/:id/reset-mfa`: removes the user's authenticator and ends their sessions. Root administrators only, never on yourself. */
export function useResetMfa() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: string) => api<{ ok: true }>(`/admin/users/${id}/reset-mfa`, { method: "POST" }), onSettled: refresh })
}

/** `POST /admin/roles`. */
export function useCreateRole() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (input: NewRoleInput) => api<{ id: string }>("/admin/roles", { method: "POST", body: input }), onSettled: refresh })
}

/** `PUT /admin/roles/:id`: replaces a custom role's description and permissions. */
export function useUpdateRole() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: ({ id, input }: { id: string; input: RoleChangeInput }) => api<{ id: string }>(`/admin/roles/${id}`, { method: "PUT", body: input }), onSettled: refresh })
}

/** `DELETE /admin/roles/:id`: a custom role nobody holds. */
export function useDeleteRole() {
  const refresh = useRefresh()
  return useMutation({ mutationFn: (id: string) => api<{ id: string }>(`/admin/roles/${id}`, { method: "DELETE" }), onSettled: refresh })
}
