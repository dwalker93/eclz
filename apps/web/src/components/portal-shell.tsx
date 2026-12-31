"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import { useTheme } from "next-themes"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@workspace/ui/components/breadcrumb"
import { Button } from "@workspace/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from "@workspace/ui/components/sidebar"
import { Separator } from "@workspace/ui/components/separator"
import { cn } from "@workspace/ui/lib/utils"
import {
  GraduationCapIcon,
  LogOutIcon,
  MoonIcon,
  PresentationIcon,
  SettingsIcon,
  SunIcon,
  UserRoundIcon,
  UsersRoundIcon,
  type LucideIcon,
} from "lucide-react"

import { api, ApiError } from "@/lib/api-client"
import { menuFor, switchedOff, type LecturerFeatures } from "@/lib/lecturer-features"
import { initialsOf } from "@/lib/profile"
import { useLoad } from "@/lib/use-load"
import { MessagesCount } from "@/components/school/messages-count"
import { NotificationBell } from "@/components/school/notification-bell"
import { lecturerNav } from "@/lib/lecturer-navigation"
import { parentNav } from "@/lib/parent-navigation"
import { studentNav, type PortalNavGroup } from "@/lib/student-navigation"

export type PortalRole = "student" | "lecturer" | "parent"

type PortalShellConfig = {
  role: PortalRole
  roleLabel: string
  homeHref: string
  nav: PortalNavGroup[]
  brandIcon: LucideIcon
  /** Role-specific My Profile page. */
  profileHref: string
  /** Shared account settings page, carrying the active role. */
  settingsHref: string
}

const portalShellConfigs: Record<PortalRole, PortalShellConfig> = {
  student: {
    role: "student",
    roleLabel: "Student portal",
    homeHref: "/portal/student",
    nav: studentNav,
    brandIcon: GraduationCapIcon,
    profileHref: "/portal/student/profile",
    settingsHref: "/portal/account/settings?role=student",
  },
  lecturer: {
    role: "lecturer",
    roleLabel: "Lecturer portal",
    homeHref: "/portal/lecturer",
    nav: lecturerNav,
    brandIcon: PresentationIcon,
    profileHref: "/portal/lecturer/profile",
    settingsHref: "/portal/account/settings?role=lecturer",
  },
  parent: {
    role: "parent",
    roleLabel: "Parent portal",
    homeHref: "/portal/parent",
    nav: parentNav,
    brandIcon: UsersRoundIcon,
    profileHref: "/portal/parent/profile",
    settingsHref: "/portal/account/settings?role=parent",
  },
}

function PortalSidebar({ config }: { config: PortalShellConfig }) {
  const pathname = usePathname()
  const BrandIcon = config.brandIcon

  return (
    <Sidebar>
      <SidebarHeader className="border-b">
        <Link
          href={config.homeHref}
          className="flex items-center gap-2.5 rounded-md px-2 py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <BrandIcon className="size-4" aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="font-heading text-sm font-semibold">ECLZ</span>
            <span className="truncate text-xs text-muted-foreground">
              {config.roleLabel}
            </span>
          </span>
        </Link>
      </SidebarHeader>

      <SidebarContent>
        <nav aria-label={config.roleLabel}>
          {config.nav.map((group) => (
            <SidebarGroup key={group.label ?? "home"}>
              {group.label ? (
                <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              ) : null}
              <SidebarGroupContent>
                <SidebarMenu>
                  {group.items.map((item) => {
                    const Icon = item.icon
                    const isActive = item.url === pathname
                    const content = (
                      <>
                        <Icon aria-hidden="true" />
                        <span>{item.title}</span>
                        {item.title === "Messages" ? <MessagesCount who={config.role} /> : null}
                      </>
                    )

                    return (
                      <SidebarMenuItem key={item.title}>
                        <SidebarMenuButton
                          render={
                            item.url ? <Link href={item.url} /> : undefined
                          }
                          isActive={isActive}
                          disabled={item.disabled}
                          aria-current={isActive ? "page" : undefined}
                          title={
                            item.disabled
                              ? `${item.title} (planned)`
                              : item.title
                          }
                        >
                          {content}
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          ))}
        </nav>
      </SidebarContent>

    </Sidebar>
  )
}

/** The signed-in person's name for the header. Until it is read, or if it cannot be, nobody is named. */
const PROFILE_PATHS: Record<PortalRole, string> = { student: "/student/profile", parent: "/parent/profile", lecturer: "/lecturer/teaching/profile" }

function PortalHeader({ config }: { config: PortalShellConfig }) {
  const pathname = usePathname()
  const { data: who } = useLoad<{ fullName: string; studentNo?: string }>(PROFILE_PATHS[config.role])
  const identity = who ? { fullName: who.fullName, initials: initialsOf(who.fullName), meta: who.studentNo ?? "" } : { fullName: "My account", initials: "ME", meta: "" }
  const { resolvedTheme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  const [signingOut, setSigningOut] = useState(false)
  const [signOutError, setSignOutError] = useState<string | null>(null)
  // Leave only once the server confirmed the session ended; on a failure stay here and say so, so nobody walks away from a shared device still signed in.
  async function signOut() {
    setSigningOut(true)
    setSignOutError(null)
    try {
      await api("/auth/sign-out", { method: "POST" })
      window.location.assign("/sign-in")
    } catch (e) {
      setSignOutError(e instanceof ApiError ? e.message : "Could not sign out. Try again.")
      setSigningOut(false)
    }
  }

  const isDark = mounted && resolvedTheme === "dark"
  const currentTitle =
    config.nav
      .flatMap((group) => group.items)
      .find((item) => item.url === pathname)?.title ?? config.roleLabel

  return (
    <header className="sticky top-0 z-50 border-b bg-card">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-2 sm:px-6">
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <SidebarTrigger className="[&_svg]:size-5!" />
          <Separator
            orientation="vertical"
            className="hidden h-4! sm:block data-vertical:self-center"
          />
          <Breadcrumb className="hidden min-w-0 sm:block">
            <BreadcrumbList>
              <BreadcrumbItem>
                <BreadcrumbLink render={<Link href={config.homeHref} />}>
                  {config.roleLabel}
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>{currentTitle}</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>

        <div className="flex items-center gap-1.5">
          {/* Lecturers have no alerts page. */}
          {config.role === "lecturer" ? null : <NotificationBell who={config.role} />}

          <Button
            variant="ghost"
            size="icon-lg"
            onClick={() => setTheme(isDark ? "light" : "dark")}
            aria-label={
              mounted
                ? `Switch to ${isDark ? "light" : "dark"} theme`
                : "Toggle theme"
            }
          >
            {isDark ? (
              <SunIcon aria-hidden="true" />
            ) : (
              <MoonIcon aria-hidden="true" />
            )}
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-lg"
                  aria-label={`Account menu for ${identity.fullName}`}
                >
                  <Avatar className="size-[inherit] rounded-[inherit] after:rounded-[inherit]">
                    <AvatarFallback className="rounded-[inherit] text-xs">
                      {identity.initials}
                    </AvatarFallback>
                  </Avatar>
                </Button>
              }
            />
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuGroup>
                <DropdownMenuLabel className="flex items-center gap-3 px-2 py-2 font-normal">
                  <Avatar size="lg">
                    <AvatarFallback>{identity.initials}</AvatarFallback>
                  </Avatar>
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-semibold text-foreground">
                      {identity.fullName}
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {identity.meta}
                    </span>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem render={<Link href={config.profileHref} />}>
                  <UserRoundIcon aria-hidden="true" />
                  My profile
                </DropdownMenuItem>
                <DropdownMenuItem render={<Link href={config.settingsHref} />}>
                  <SettingsIcon aria-hidden="true" />
                  Account settings
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  closeOnClick={false}
                  disabled={signingOut}
                  onClick={() => void signOut()}
                >
                  <LogOutIcon aria-hidden="true" />
                  {signingOut ? "Signing out…" : "Sign out"}
                </DropdownMenuItem>
                {signOutError ? (
                  <p role="alert" className="px-2 py-1.5 text-xs leading-relaxed text-destructive">
                    {signOutError}
                  </p>
                ) : null}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  )
}

function NotAvailable({ home }: { home: string }) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-3 p-4 sm:p-6">
      <h1 className="text-2xl font-semibold">Not available</h1>
      <p className="text-sm text-muted-foreground">This feature is switched off. Contact the office if you think you should have it.</p>
      <Link href={home} className="text-sm font-medium underline underline-offset-4">
        Back to the dashboard
      </Link>
    </main>
  )
}

export function PortalShell({
  role = "student",
  children,
}: {
  role?: PortalRole
  children: React.ReactNode
}) {
  const config = portalShellConfigs[role]
  const pathname = usePathname()
  // Only the lecturer portal has pages that a switch takes away. Read again on each page, as the office may have changed it.
  const { data: features, error, reload } = useLoad<LecturerFeatures>(role === "lecturer" ? "/lecturer/teaching/features" : null)
  useEffect(() => {
    reload()
  }, [pathname, reload])
  const menu = role === "lecturer" ? { ...config, nav: menuFor(config.nav, features, error !== undefined) } : config

  return (
    <div className="flex min-h-dvh w-full">
      <SidebarProvider className="min-w-0">
        <PortalSidebar config={menu} />
        <div className="flex min-w-0 flex-1 flex-col">
          <PortalHeader config={config} />
          {switchedOff(pathname, features) ? <NotAvailable home={config.homeHref} /> : children}
        </div>
      </SidebarProvider>
    </div>
  )
}
