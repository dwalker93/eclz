"use client"

import { useRef } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import {
  CalendarClockIcon,
  InfoIcon,
  MegaphoneIcon,
  PencilIcon,
  TargetIcon,
  Trash2Icon,
} from "lucide-react"

import { NoticeStatusBadge } from "@/components/notices/notice-status-badge"
import { audienceHints, audienceTypeLabels, branchLabel } from "@/hooks/notices/notice-view"
import type { NoticeRow } from "@/hooks/notices/types"
import { formatInstant } from "@/hooks/payments/payment-view"

type NoticeDetailSheetProps = {
  notice: NoticeRow | null
  timeZone: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onEdit: (notice: NoticeRow) => void
  onDelete: (notice: NoticeRow) => void
}

export function NoticeDetailSheet({
  notice,
  timeZone,
  open,
  onOpenChange,
  onEdit,
  onDelete,
}: NoticeDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-3xl"
      >
        {notice ? (
          <>
            <SheetHeader
              ref={headerRef}
              tabIndex={-1}
              className="border-b p-6 pr-14 outline-none"
            >
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                {notice.title}
                <NoticeStatusBadge state={notice.state} />
              </SheetTitle>
              <SheetDescription>
                {notice.authorName} · {branchLabel(notice)}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <StateBanner notice={notice} timeZone={timeZone} />

              <section className="flex flex-col gap-3">
                <SectionHeading icon={<MegaphoneIcon />} title="Notice" />
                <article className="rounded-lg border bg-muted/20 p-5 text-sm whitespace-pre-line">
                  {notice.body}
                </article>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading icon={<CalendarClockIcon />} title="Publishing window" />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-lg border p-4 sm:grid-cols-2">
                  <ProfileField label="Publish" value={formatInstant(notice.publishedAt, timeZone)} />
                  <ProfileField label="Expires" value={notice.expiresAt ? formatInstant(notice.expiresAt, timeZone) : "No expiry"} />
                  <ProfileField label="Branch" value={branchLabel(notice)} />
                  <ProfileField label="Author" value={notice.authorName} />
                </dl>
              </section>

              <section className="flex flex-col gap-3">
                <SectionHeading icon={<TargetIcon />} title="Who sees it" />
                <div className="flex flex-col divide-y rounded-lg border">
                  {notice.targets.map((target) => (
                    <div key={`${target.type}:${target.id}`} className="flex flex-col gap-0.5 px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <Badge variant="outline" className="shrink-0 rounded-full text-muted-foreground">
                          {audienceTypeLabels[target.type]}
                        </Badge>
                        <span className="truncate text-sm">{target.label}</span>
                      </div>
                      <span className="text-xs text-muted-foreground">{audienceHints[target.type]}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                  <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                  <span>Publishing sends no SMS, email or in-app alert. People see the notice when they open their notices.</span>
                </div>
              </section>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t bg-popover p-4">
              <Button
                variant="outline"
                className="text-destructive"
                onClick={() => {
                  onOpenChange(false)
                  onDelete(notice)
                }}
              >
                <Trash2Icon data-icon="inline-start" />
                Delete
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="outline" onClick={() => onOpenChange(false)}>
                  Close
                </Button>
                <Button
                  disabled={!timeZone}
                  onClick={() => {
                    onOpenChange(false)
                    onEdit(notice)
                  }}
                >
                  <PencilIcon data-icon="inline-start" />
                  Edit notice
                </Button>
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function StateBanner({ notice, timeZone }: { notice: NoticeRow; timeZone: string | null }) {
  const [tone, text] =
    notice.state === "scheduled"
      ? ["border-sky-600/20 bg-sky-500/10 text-sky-800 dark:text-sky-300", `Scheduled for ${formatInstant(notice.publishedAt, timeZone)}. Nobody sees it yet.`]
      : notice.state === "expired"
        ? ["bg-muted/40 text-muted-foreground", `Expired on ${formatInstant(notice.expiresAt, timeZone)}. Nobody sees it any more.`]
        : ["border-emerald-600/20 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300", `Published on ${formatInstant(notice.publishedAt, timeZone)}.`]
  return (
    <div className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${tone}`}>
      <InfoIcon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </div>
  )
}

function SectionHeading({
  icon,
  title,
  aside,
}: {
  icon: ReactNode
  title: string
  aside?: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <span className="text-muted-foreground [&>svg]:size-4">{icon}</span>
        {title}
      </h3>
      {aside}
    </div>
  )
}

function ProfileField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
}
