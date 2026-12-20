import { keepPreviousData, useQuery } from "@tanstack/react-query"

import { api } from "@/lib/api-client"
import { usersRolesKeys } from "./keys"
import type { PermissionRow, RoleRow, UserDetail, UserRow, UsersParams } from "./types"
import { usersQuery } from "./users-roles-view"

/** `GET /admin/users`: one page of the register. The previous page stays on screen while the next loads, and the screen shows rows only for a settled answer. */
export function useUsers(params: UsersParams) {
  return useQuery({
    queryKey: usersRolesKeys.list(params),
    placeholderData: keepPreviousData,
    queryFn: ({ signal }) => api<{ users: UserRow[]; total: number }>(`/admin/users?${usersQuery(params)}`, { signal }),
  })
}

/** `GET /admin/users/:id`: one user in full; off while no user is open. */
export function useUserDetail(id: string | null) {
  return useQuery({
    queryKey: usersRolesKeys.detail(id ?? ""),
    enabled: id !== null,
    queryFn: ({ signal }) => api<UserDetail>(`/admin/users/${id}`, { signal }),
  })
}

/** `GET /admin/roles`: every role with its permission codes and holders. */
export function useRoles() {
  return useQuery({ queryKey: usersRolesKeys.roles(), queryFn: ({ signal }) => api<{ roles: RoleRow[] }>("/admin/roles", { signal }).then((r) => r.roles) })
}

/** `GET /admin/permissions`: the catalogue. */
export function usePermissions() {
  return useQuery({ queryKey: usersRolesKeys.permissions(), queryFn: ({ signal }) => api<{ permissions: PermissionRow[] }>("/admin/permissions", { signal }).then((r) => r.permissions) })
}

/**
 * The signed-in person: their id from `/auth/me` and whether they are a root administrator (an all-branches `root_admin` assignment in their own user
 * record). The buttons use it as a hint; the server checks again.
 */
export function useSignedInPerson() {
  const me = useQuery({ queryKey: usersRolesKeys.me(), staleTime: 5 * 60_000, queryFn: ({ signal }) => api<{ userId: string }>("/auth/me", { signal }) })
  const own = useUserDetail(me.data?.userId ?? null)
  const isRoot = own.data?.assignments.some((a) => a.role === "root_admin" && a.branchId === null) ?? false
  return { userId: me.data?.userId ?? null, isRoot, loading: me.isPending || (me.data !== undefined && own.isPending) }
}
