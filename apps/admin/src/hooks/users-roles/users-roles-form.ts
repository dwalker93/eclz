/** What the role editor and the assign dialog check before asking the server, as plain functions. The server checks everything again. */
import type { AssignInput, NewRoleInput, RoleInput } from "./types"
import { ALL_BRANCHES, ROLE_NAME } from "./users-roles-view"

export const DESCRIPTION_MAX = 300
export const PERMISSIONS_MAX = 200

export type RoleDraft = { name: string; description: string; codes: string[] }
export type RoleErrors = Partial<Record<"name" | "description" | "codes", string>>

/** The request body for a new role, or what is wrong. */
export function validateNewRole(draft: RoleDraft, taken: string[]): { body: NewRoleInput; errors: null } | { body: null; errors: RoleErrors } {
  const errors: RoleErrors = {}
  const name = draft.name.trim()
  if (!ROLE_NAME.test(name)) errors.name = "Use 2 to 50 lower-case letters, digits or underscores, starting with a letter."
  else if (taken.includes(name)) errors.name = "A role with that name exists."
  const rest = validateRoleChange(draft)
  if (rest.errors) Object.assign(errors, rest.errors)
  if (Object.keys(errors).length > 0) return { body: null, errors }
  return { body: { name, ...rest.body! }, errors: null }
}

/** The request body to change a role's description and permissions, or what is wrong. */
export function validateRoleChange(draft: Pick<RoleDraft, "description" | "codes">): { body: RoleInput; errors: null } | { body: null; errors: RoleErrors } {
  const errors: RoleErrors = {}
  const description = draft.description.trim()
  if (description.length > DESCRIPTION_MAX) errors.description = `Keep the description within ${DESCRIPTION_MAX} characters.`
  if (draft.codes.length === 0) errors.codes = "Choose at least one permission."
  else if (draft.codes.length > PERMISSIONS_MAX) errors.codes = `Choose at most ${PERMISSIONS_MAX} permissions.`
  if (Object.keys(errors).length > 0) return { body: null, errors }
  return { body: { description: description || null, permissionCodes: [...new Set(draft.codes)].sort() }, errors: null }
}

/** Whether a role draft differs from the saved role: the description (blank is none) or the set of permissions. */
export function roleChanged(saved: { description: string | null; permissionCodes: string[] }, draft: Pick<RoleDraft, "description" | "codes">): boolean {
  if ((saved.description ?? "").trim() !== draft.description.trim()) return true
  const a = [...new Set(saved.permissionCodes)].sort()
  const b = [...new Set(draft.codes)].sort()
  return a.length !== b.length || a.some((c, i) => c !== b[i])
}

/** The role as it was when the administrator chose it. */
export type PickedRole = { id: string; name: string }

/**
 * Whether the chosen role is still the one on offer: the same id under the same name. A role deleted and made again under the name, renamed, or no
 * longer offered has to be chosen again; the name is never looked up to fill in an id at submit.
 */
export function pickedRole(picked: PickedRole | null, offered: PickedRole[]): { current: PickedRole | null; replaced: boolean } {
  const current = picked && offered.some((r) => r.id === picked.id && r.name === picked.name) ? picked : null
  return { current, replaced: picked !== null && current === null }
}

export type AssignDraft = { roleName: string; branch: string }
export type AssignErrors = Partial<Record<"roleName" | "branch", string>>

/** The request body to give a role, or what is wrong. `root_admin` is only for all branches. */
export function validateAssign(draft: AssignDraft, userId: string, held: { role: string; branchId: string | null }[]): { body: AssignInput; errors: null } | { body: null; errors: AssignErrors } {
  const errors: AssignErrors = {}
  if (!draft.roleName) errors.roleName = "Choose a role."
  if (!draft.branch) errors.branch = "Choose a branch, or all branches."
  const branchId = draft.branch === ALL_BRANCHES ? null : draft.branch
  if (draft.roleName === "root_admin" && branchId !== null) errors.branch = "The root administrator role applies to all branches."
  if (!errors.roleName && !errors.branch && held.some((h) => h.role === draft.roleName && h.branchId === branchId)) errors.roleName = "The user already has this role there."
  if (Object.keys(errors).length > 0) return { body: null, errors }
  return { body: { userId, roleName: draft.roleName, branchId }, errors: null }
}
