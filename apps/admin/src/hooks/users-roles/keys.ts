import type { UsersParams } from "./types"

/** Every query key of the Users & Roles screen, from one root. */
export const usersRolesKeys = {
  all: ["users-roles"] as const,
  users: () => [...usersRolesKeys.all, "users"] as const,
  list: (params: UsersParams) => [...usersRolesKeys.users(), "list", params] as const,
  detail: (id: string) => [...usersRolesKeys.users(), "detail", id] as const,
  roles: () => [...usersRolesKeys.all, "roles"] as const,
  permissions: () => [...usersRolesKeys.all, "permissions"] as const,
  me: () => [...usersRolesKeys.all, "me"] as const,
}
