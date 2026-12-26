"use client"

import { usePathname } from "next/navigation"

import { SidebarProvider } from "@workspace/ui/components/sidebar"
import { AccountGuard } from "./account-guard"
import { AppSidebar } from "./app-sidebar"
import { AppHeader } from "./app-header"
import { useOrganization } from "@/hooks/organization/use-organization"

/** Reads the organization's settings once the person is signed in, so the date-dependent screens find them already loaded. Draws nothing. */
function OrganizationPrefetch() {
  useOrganization()
  return null
}

export function AppShell({ children }: { children: React.ReactNode }) {
  // The sign-in page stands alone: no sidebar or header before there is a session.
  const pathname = usePathname()
  if (pathname === "/login") return <>{children}</>
  // A printable receipt has no sidebar or header either, but still follows a change of account.
  if (pathname === "/receipts/print")
    return (
      <div className="min-h-dvh w-full">
        <AccountGuard />
        {children}
      </div>
    )
  return (
    <div className="flex min-h-dvh w-full">
      <AccountGuard />
      <OrganizationPrefetch />
      <SidebarProvider className="min-w-0">
        <AppSidebar />
        <div className="flex min-w-0 flex-1 flex-col">
          <AppHeader />
          {children}
        </div>
      </SidebarProvider>
    </div>
  )
}
