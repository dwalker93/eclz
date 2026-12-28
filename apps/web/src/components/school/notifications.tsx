"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"

import { LoadState } from "@/components/billing/billing-screen"
import { PortalPageHeader } from "@/components/portal-page-header"
import type { Audience } from "@/components/school/notices"
import { Empty } from "@/components/school/shared"
import { api } from "@/lib/api-client"
import { instantText } from "@/lib/billing"
import { INBOX_CHANGED, type Inbox } from "@/lib/inbox"
import { useLoad } from "@/lib/use-load"

export function NotificationsScreen({ who }: { who: Audience }) {
  const { data, error, reload } = useLoad<Inbox>(`/${who}/notifications`)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)

  async function mark(path: string, body: unknown) {
    setBusy(true)
    setFailed(null)
    try {
      await api(`/${who}/notifications/${path}`, { method: "POST", body })
      window.dispatchEvent(new Event(INBOX_CHANGED))
      reload()
    } catch (e) {
      setFailed(e instanceof Error ? e.message : "Could not mark it as read.")
    } finally {
      setBusy(false)
    }
  }

  const newest = data?.notifications[0]
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader
        title="Notifications"
        description="Alerts sent to you, newest first."
        actions={
          newest && data.unread > 0 ? (
            <Button variant="outline" disabled={busy} onClick={() => void mark("read-all", { upTo: newest.id })}>
              Mark all as read
            </Button>
          ) : undefined
        }
      />
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {failed}
        </p>
      ) : null}
      {!data ? (
        <LoadState error={error} onRetry={reload} />
      ) : data.notifications.length === 0 ? (
        <Empty text="You have no notifications yet." />
      ) : (
        <ul className="flex flex-col gap-3">
          {data.notifications.map((n) => (
            <li key={n.id} className={`flex flex-wrap items-start justify-between gap-3 rounded-lg border p-4 ${n.readAt ? "" : "bg-muted/40"}`}>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-medium break-words">{n.subject}</h2>
                  {n.readAt ? null : <Badge>New</Badge>}
                </div>
                <p className="text-sm break-words">{n.body}</p>
                <p className="text-xs text-muted-foreground">{instantText(n.createdAt, data.timeZone)}</p>
              </div>
              {n.readAt ? null : (
                <Button variant="ghost" size="sm" disabled={busy} aria-label={`Mark as read: ${n.subject}`} onClick={() => void mark("read", { ids: [n.id] })}>
                  Mark as read
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </main>
  )
}
