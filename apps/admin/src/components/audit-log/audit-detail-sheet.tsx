import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Separator } from "@workspace/ui/components/separator"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import {
  CircleAlertIcon,
  ClipboardCopyIcon,
  CpuIcon,
  FingerprintIcon,
  InfoIcon,
  ScrollTextIcon,
  UserRoundIcon,
} from "lucide-react"

import { AuditJsonView } from "@/components/audit-log/audit-json-view"
import { entityTypeLabel, fieldCount } from "@/hooks/audit-log/audit-view"
import type { AuditEntry } from "@/hooks/audit-log/types"
import { useAuditEntry } from "@/hooks/audit-log/use-audit-log"
import { formatInstant } from "@/hooks/payments/payment-view"
import { ApiError } from "@/lib/api-client"

type AuditDetailSheetProps = {
  /** The row that was opened. An entry never changes, so the row is as good as a fresh read; only the data is fetched. */
  record: AuditEntry | null
  timeZone: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onNotice: (message: string) => void
}

export function AuditDetailSheet({
  record,
  timeZone,
  open,
  onOpenChange,
  onNotice,
}: AuditDetailSheetProps) {
  const detail = useAuditEntry(open && record ? record.id : null)
  const data =
    record && detail.data?.entry.id === record.id ? detail.data.entry : null
  const actor = record?.actorUserId ? record.actorName : "System"

  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id)
      onNotice(`Copied the entry ID ${id}.`)
    } catch {
      onNotice("Could not copy. Select the entry ID and copy it by hand.")
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:sm:max-w-2xl"
      >
        {record ? (
          <>
            <SheetHeader className="border-b p-6 pr-14">
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline" className="rounded-full">
                    <ScrollTextIcon aria-hidden="true" />
                    {entityTypeLabel(record.entityType)}
                  </Badge>
                  <span className="text-xs text-muted-foreground">
                    {formatInstant(record.at, timeZone)}
                  </span>
                </div>
                <SheetTitle className="font-mono text-lg">
                  {record.action}
                </SheetTitle>
                <SheetDescription>
                  {record.entityId ?? "No record ID"}
                </SheetDescription>
                <div className="flex flex-wrap items-center gap-1.5">
                  {record.actorUserId === null ? (
                    <Badge variant="secondary" className="rounded-full">
                      <CpuIcon data-icon="inline-start" />
                      System
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="rounded-full">
                      <UserRoundIcon data-icon="inline-start" />
                      {record.actorName}
                    </Badge>
                  )}
                </div>
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-6 p-6">
              <div className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                <InfoIcon
                  className="mt-0.5 size-3.5 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  This register is append-only. Records cannot be edited or
                  deleted, and this page makes no changes.
                </span>
              </div>

              <section className="flex flex-col gap-3">
                <SectionHeading
                  icon={<FingerprintIcon aria-hidden="true" />}
                  title="Record"
                />
                <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                  <Field
                    label="Timestamp"
                    value={formatInstant(record.at, timeZone)}
                  />
                  <Field label="Actor" value={actor} />
                  <Field label="Action" value={record.action} mono />
                  <Field
                    label="Entity type"
                    value={entityTypeLabel(record.entityType)}
                  />
                  <Field
                    label="Record ID"
                    value={record.entityId ?? "—"}
                    mono
                  />
                  <Field label="Entry ID" value={record.id} mono />
                </dl>

                <div className="flex flex-col gap-1 rounded-lg border p-3">
                  <span className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    <CircleAlertIcon className="size-3.5" aria-hidden="true" />
                    Reason
                  </span>
                  <span className="text-sm">
                    {record.reason ?? "No reason recorded."}
                  </span>
                </div>

                <Button
                  variant="outline"
                  size="sm"
                  className="w-fit"
                  onClick={() => void copyId(record.id)}
                >
                  <ClipboardCopyIcon data-icon="inline-start" />
                  Copy entry ID
                </Button>
              </section>

              <Separator />

              <section className="flex flex-col gap-4">
                <SectionHeading
                  icon={<ScrollTextIcon aria-hidden="true" />}
                  title="Change detail"
                  aside={
                    data ? (
                      <Badge variant="outline" className="rounded-full">
                        {fieldCount(data.before) + fieldCount(data.after)}{" "}
                        fields
                      </Badge>
                    ) : null
                  }
                />

                {detail.isError && !data ? (
                  <div
                    role="alert"
                    className="flex items-center gap-3 text-sm text-destructive"
                  >
                    <p>
                      {detail.error instanceof ApiError
                        ? detail.error.message
                        : "Could not load the change detail."}
                    </p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void detail.refetch()}
                    >
                      Try again
                    </Button>
                  </div>
                ) : !data ? (
                  <Skeleton className="h-24 w-full" />
                ) : (
                  <>
                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-medium">Before</span>
                      <AuditJsonView
                        key={`before-${record.id}`}
                        value={data.before}
                        label="before"
                      />
                    </div>

                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-medium">After</span>
                      <AuditJsonView
                        key={`after-${record.id}`}
                        value={data.after}
                        label="after"
                      />
                    </div>
                  </>
                )}

                <p className="flex items-start gap-2 text-xs text-muted-foreground">
                  <InfoIcon
                    className="mt-0.5 size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  Passwords, keys, tokens, card numbers and NIC values are
                  masked before they are sent.
                </p>
              </section>
            </div>

            <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t bg-popover p-4">
              <Button variant="outline" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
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

function Field({
  label,
  value,
  mono,
}: {
  label: string
  value: string
  mono?: boolean
}) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd
        className={
          mono ? "font-mono text-sm break-words" : "text-sm break-words"
        }
      >
        {value}
      </dd>
    </div>
  )
}
