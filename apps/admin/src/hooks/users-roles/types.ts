export type UserKind = "staff" | "lecturer" | "student" | "guardian"
export type UserStatus = "active" | "disabled"

export type UserRow = {
  id: string
  name: string
  email: string | null
  username: string | null
  phone: string | null
  status: UserStatus
  lastLoginAt: string | null
  twoFactorEnabled: boolean
  kinds: UserKind[]
  roleCount: number
}

export type UsersParams = { page: number; search: string; status: string; kind: string }

export type UserAssignment = { id: string; role: string; roleId: string; branchId: string | null; branchName: string | null }
export type UserProfile = { kind: Exclude<UserKind, "staff">; id: string; label: string; hint: string | null }

export type UserDetail = {
  user: { id: string; name: string; email: string | null; username: string | null; phone: string | null; status: UserStatus; lastLoginAt: string | null; createdAt: string; twoFactorEnabled: boolean }
  profiles: UserProfile[]
  assignments: UserAssignment[]
}

export type RoleRow = { id: string; name: string; description: string | null; isSystem: boolean; permissionCodes: string[]; holders: number }
export type PermissionRow = { code: string; description: string | null; roles: string[] }

export type RoleInput = { description: string | null; permissionCodes: string[] }
/** An edit also says which permissions it started from, so the server can refuse it when someone else changed them meanwhile. */
export type RoleChangeInput = RoleInput & { basePermissionCodes: string[] }
export type NewRoleInput = RoleInput & { name: string }
/** `roleId` is the role the person reviewed; the server refuses it if a role of that name was deleted and made again since. */
export type AssignInput = { userId: string; roleName: string; roleId?: string; branchId: string | null }
