"use client"

import Link from "next/link"

import { Badge } from "@workspace/ui/components/badge"

import { LoadState } from "@/components/billing/billing-screen"
import { PortalPageHeader } from "@/components/portal-page-header"
import { Empty } from "@/components/school/shared"
import { instantText } from "@/lib/billing"
import type { Notice, NoticeFeed } from "@/lib/inbox"
import { useLoad } from "@/lib/use-load"

export type Audience = "student" | "parent"

function NoticeItem({ notice, timeZone, short }: { notice: Notice; timeZone: string; short?: boolean }) {
  return (
    <li className="flex flex-col gap-1 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-medium break-words">{notice.title}</h3>
        {notice.children?.map((name, i) => (
          <Badge key={i} variant="secondary">
            {name}
          </Badge>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{instantText(notice.publishedAt, timeZone)}</p>
      <p className={`text-sm break-words whitespace-pre-line ${short ? "line-clamp-2" : ""}`}>{notice.body}</p>
    </li>
  )
}

function NoticeList({ who, limit }: { who: Audience; limit?: number }) {
  const { data, error, reload } = useLoad<NoticeFeed>(`/${who}/notices`)
  if (!data) return <LoadState error={error} onRetry={reload} />
  if (data.notices.length === 0) return <Empty text="There are no notices for you right now." />
  return (
    <ul className="flex flex-col gap-3">
      {data.notices.slice(0, limit).map((n) => (
        <NoticeItem key={n.id} notice={n} timeZone={data.timeZone} short={limit !== undefined} />
      ))}
    </ul>
  )
}

export function NoticesScreen({ who }: { who: Audience }) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-4 sm:p-6">
      <PortalPageHeader title="Notices" description={who === "parent" ? "Notices for your children, newest first." : "Notices for you, newest first."} />
      <NoticeList who={who} />
    </main>
  )
}

/** The three newest, on the dashboard. */
export function LatestNotices({ who }: { who: Audience }) {
  return (
    <section aria-labelledby="latest-notices" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="latest-notices" className="text-lg font-semibold">
          Latest notices
        </h2>
        <Link href={`/portal/${who}/notices`} className="text-sm underline underline-offset-4">
          All notices
        </Link>
      </div>
      <NoticeList who={who} limit={3} />
    </section>
  )
}
