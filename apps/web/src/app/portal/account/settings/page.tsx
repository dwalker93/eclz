import type { Metadata } from "next"
import { cookies } from "next/headers"

import { AccountSettings } from "@/components/account-settings"
import { ParentChildProvider } from "@/components/parent-child-context"
import { PortalShell } from "@/components/portal-shell"
import { PORTAL_ROLE_COOKIE, resolvePortalRole } from "@/lib/portal-role"

export const metadata: Metadata = {
  title: "Account Settings",
}

/**
 * Account settings is shared by every role. It sits outside the proxied role
 * tree (`/portal/account/...` is excluded from the rewrite), so it resolves the
 * active role from the demo cookie, with a `?role=` fallback for direct links.
 */
export default async function AccountSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const [params, cookieStore] = await Promise.all([searchParams, cookies()])
  const queryRole = Array.isArray(params.role) ? params.role[0] : params.role
  const role = resolvePortalRole(
    cookieStore.get(PORTAL_ROLE_COOKIE)?.value ?? queryRole
  )

  if (role === "parent") {
    return (
      <ParentChildProvider>
        <PortalShell role="parent">
          <AccountSettings role="parent" />
        </PortalShell>
      </ParentChildProvider>
    )
  }

  return (
    <PortalShell role={role}>
      <AccountSettings role={role} />
    </PortalShell>
  )
}
