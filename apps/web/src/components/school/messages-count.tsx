"use client"

import { usePathname } from "next/navigation"
import { useEffect } from "react"

import { Badge } from "@workspace/ui/components/badge"

import type { Audience } from "@/components/school/notices"
import { MESSAGES_CHANGED } from "@/lib/inbox"
import { useLoad } from "@/lib/use-load"

/** How many conversations have something new, beside Messages in the menu. Read again on each page and after reading one. */
export function MessagesCount({ who }: { who: Audience | "lecturer" }) {
  const pathname = usePathname()
  const { data, reload } = useLoad<{ unread: number }>(`/${who}/messages/unread`)
  useEffect(() => {
    reload()
  }, [pathname, reload])
  useEffect(() => {
    window.addEventListener(MESSAGES_CHANGED, reload)
    return () => window.removeEventListener(MESSAGES_CHANGED, reload)
  }, [reload])
  return data?.unread ? (
    <Badge className="ml-auto" aria-label={`${data.unread} with new messages`}>
      {data.unread}
    </Badge>
  ) : null
}
