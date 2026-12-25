"use client"

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@workspace/ui/components/sidebar"
import Link from "next/link"
import { usePathname } from "next/navigation"

import { badgeText } from "@/hooks/dashboard/dashboard-view"
import { useMenuCounts } from "@/hooks/dashboard/use-dashboard"
import { sidebarNav } from "@/lib/navigation"

export function AppSidebar() {
  const pathname = usePathname()
  const { setOpenMobile } = useSidebar()
  const counts = useMenuCounts()
  const badges: Record<string, string | null> = {
    "/payments": badgeText(counts.data?.pendingPayments),
  }

  return (
    <Sidebar>
      <SidebarContent>
        {sidebarNav.map((group) => (
          <SidebarGroup key={group.label ?? "overview"}>
            {group.label ? (
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            ) : null}
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map(({ title, url, icon: Icon }) => (
                  <SidebarMenuItem key={title}>
                    <SidebarMenuButton
                      // A client-side link keeps the layout mounted, so choosing a page closes the mobile sheet by hand; on desktop this does nothing.
                      render={<Link href={url} onClick={() => setOpenMobile(false)} />}
                      isActive={url !== "#" && pathname === url}
                    >
                      <Icon />
                      <span>{title}</span>
                    </SidebarMenuButton>
                    {badges[url] ? (
                      <SidebarMenuBadge className="top-1/2! right-2 -translate-y-1/2! rounded-full bg-primary/10">
                        {badges[url]}
                      </SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
    </Sidebar>
  )
}
