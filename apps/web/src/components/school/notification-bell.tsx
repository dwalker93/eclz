"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useEffect } from "react"
import { BellIcon } from "lucide-react"

import type { Audience } from "@/components/school/notices"
import { INBOX_CHANGED } from "@/lib/inbox"
import { useLoad } from "@/lib/use-load"

/** The header's way to the person's alerts, with how many are unread. Read again on each page and after marking. */
export function NotificationBell({ who }: { who: Audience }) {
  const pathname = usePathname()
  const { data, reload } = useLoad<{ unread: number }>(`/${who}/notifications/unread`)

  useEffect(() => {
    reload()
  }, [pathname, reload])
  useEffect(() => {
    window.addEventListener(INBOX_CHANGED, reload)
    return () => window.removeEventListener(INBOX_CHANGED, reload)
  }, [reload])

  const unread = data?.unread ?? 0
  return (
    <Link
      href={`/portal/${who}/notifications`}
      aria-label={unread ? `Notifications, ${unread} unread` : "Notifications"}
      className="relative inline-flex size-10 items-center justify-center rounded-md transition-colors outline-none hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <BellIcon className="size-5" aria-hidden="true" />
      {unread ? (
        <span aria-hidden="true" className="absolute top-1 right-0.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10px] leading-4 font-medium text-primary-foreground tabular-nums ring-2 ring-card">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </Link>
  )
}
