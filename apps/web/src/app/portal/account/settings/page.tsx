import type { Metadata } from "next"
import { cookies } from "next/headers"

import { AccountSettings } from "@/components/account-settings"
import { PortalShell } from "@/components/portal-shell"
import { PORTAL_ROLE_COOKIE, resolvePortalRole } from "@/lib/portal-role"

export const metadata: Metadata = {
  title: "Account Settings",
}

/** One page for every role. The role only chooses the menu around it; what the page does is decided by who is signed in. */
export default async function AccountSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const [params, cookieStore] = await Promise.all([searchParams, cookies()])
  const queryRole = Array.isArray(params.role) ? params.role[0] : params.role

  return (
    <PortalShell role={resolvePortalRole(queryRole ?? cookieStore.get(PORTAL_ROLE_COOKIE)?.value)}>
      <AccountSettings />
    </PortalShell>
  )
}
