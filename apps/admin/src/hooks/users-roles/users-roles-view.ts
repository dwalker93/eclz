/** What the Users & Roles screen shows, as plain functions. */
import type { PermissionRow, UserAssignment, UserKind, UserRow, UserStatus, UsersParams } from "./types"

export const USER_PAGE_SIZE = 20
export const ALL = "all"
export const ALL_BRANCHES = "all-branches"

export const kindLabels: Record<UserKind, string> = { staff: "Staff", lecturer: "Lecturer", student: "Student", guardian: "Guardian" }
export const statusLabels: Record<UserStatus, string> = { active: "Active", disabled: "Disabled" }

const applied = (v: string) => (v && v !== ALL ? v : null)

/** The query string of `GET /admin/users`: "all" and an empty search are left out. */
export function usersQuery(p: UsersParams): URLSearchParams {
  const qs = new URLSearchParams({ limit: String(USER_PAGE_SIZE), offset: String(Math.max(0, p.page) * USER_PAGE_SIZE) })
  const search = p.search.trim().slice(0, 100)
  if (search) qs.set("q", search)
  for (const [key, value] of [["status", p.status], ["kind", p.kind]] as const) {
    const v = applied(value)
    if (v) qs.set(key, v)
  }
  return qs
}

export const hasActiveFilters = (p: Pick<UsersParams, "search" | "status" | "kind">) => p.search.trim().length > 0 || [p.status, p.kind].some((v) => applied(v) !== null)

/** "All branches" or the branch's name, for one assignment. */
export const assignmentBranch = (a: Pick<UserAssignment, "branchId" | "branchName">) => (a.branchId === null ? "All branches" : a.branchName || "A branch")

/** "No roles", "1 role" or "3 roles". */
export const roleCountText = (n: number) => (n <= 0 ? "No roles" : n === 1 ? "1 role" : `${n} roles`)

/** "Held by nobody", "1 user" or "4 users". */
export const holdersText = (n: number) => (n <= 0 ? "Nobody holds it" : n === 1 ? "1 user" : `${n} users`)

/** The part of a permission code before the dot: `payments.verify` belongs to "payments". */
export const permissionArea = (code: string) => (code.includes(".") ? code.slice(0, code.indexOf(".")) : code)

const AREA_LABELS: Record<string, string> = { roles: "Roles", audit: "Audit", reports: "Reports", content: "Content", exams: "Exams", fees: "Fees", organization: "Organization" }
/** An area's heading: a known word, else the area with its first letter in capitals. */
export const areaLabel = (area: string) => AREA_LABELS[area] ?? (area ? area[0]!.toUpperCase() + area.slice(1).replace(/_/g, " ") : "Other")

/** The catalogue in groups by area, areas and codes in order. */
export function groupPermissions<T extends Pick<PermissionRow, "code">>(rows: T[]): { area: string; label: string; permissions: T[] }[] {
  const by = new Map<string, T[]>()
  for (const r of [...rows].sort((a, b) => a.code.localeCompare(b.code))) {
    const area = permissionArea(r.code)
    by.set(area, [...(by.get(area) ?? []), r])
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([area, permissions]) => ({ area, label: areaLabel(area), permissions }))
}

/** A role name as typed: 2 to 50 lower-case letters, digits or underscores, starting with a letter. */
export const ROLE_NAME = /^[a-z][a-z0-9_]{1,49}$/

/**
 * Whether the signed-in person may reset a user's two-step sign-in from this row: only a root administrator, never on their own account, and only for
 * a user who has one.
 */
export const canResetMfa = (row: Pick<UserRow, "id" | "twoFactorEnabled">, me: { userId: string | null; isRoot: boolean }) =>
  me.isRoot && me.userId !== null && row.id.toLowerCase() !== me.userId.toLowerCase() && row.twoFactorEnabled

/** Disabling is refused for your own account. Enabling is always allowed. */
export const canToggleStatus = (row: Pick<UserRow, "id" | "status">, me: { userId: string | null }) =>
  row.status === "disabled" || me.userId === null || row.id.toLowerCase() !== me.userId.toLowerCase()

/** Roles that can be assigned from the dialog to this user: the lecturer role only for a user who has a lecturer record. */
export function assignableRoles<T extends { name: string }>(roles: T[], hasLecturerRecord: boolean): T[] {
  return roles.filter((r) => r.name !== "lecturer" || hasLecturerRecord)
}
