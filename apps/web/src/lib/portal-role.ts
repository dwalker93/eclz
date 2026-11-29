/**
 * Local demo portal role.
 *
 * There is no authentication in this UI preview. The active role is stored in a
 * cookie so `src/proxy.ts` can read it on the server and rewrite the role-less
 * `/portal/...` URLs to the matching internal role tree. Client components set
 * the cookie from the demo role switcher in the account menu.
 */
export const PORTAL_ROLES = ["student", "lecturer", "parent"] as const

export type PortalRole = (typeof PORTAL_ROLES)[number]

export const PORTAL_ROLE_COOKIE = "eclz_portal_role"

export const DEFAULT_PORTAL_ROLE: PortalRole = "student"

export function isPortalRole(
  value: string | null | undefined
): value is PortalRole {
  return !!value && (PORTAL_ROLES as readonly string[]).includes(value)
}

export function resolvePortalRole(
  value: string | null | undefined
): PortalRole {
  return isPortalRole(value) ? value : DEFAULT_PORTAL_ROLE
}

/**
 * `usePathname()` may report either the role-less URL the visitor sees
 * (`/portal/timetable`) or, depending on how the rewrite is resolved, the
 * internal destination (`/portal/parent/timetable`). Normalising lets the
 * navigation active state work in both cases.
 */
export function stripPortalRolePrefix(pathname: string): string {
  const match = pathname.match(/^\/portal\/([^/]+)(\/.*)?$/)

  if (match && isPortalRole(match[1])) {
    return `/portal${match[2] ?? ""}`
  }

  return pathname
}
