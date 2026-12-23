"use client"

import { useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"

import {
  NotificationChannelBadge,
  NotificationStatusBadge,
} from "@/components/notifications/notification-badges"
import { actionFor, attemptNote, channelLabels, eventLabel } from "@/hooks/notifications/notification-view"
import type { DeliveryRow } from "@/hooks/notifications/types"
import { useResolve, useRetry } from "@/hooks/notifications/use-notifications"
import { formatInstant } from "@/hooks/payments/payment-view"

type NotificationDetailSheetProps = {
  row: DeliveryRow | null
  timeZone: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onDone: (message: string) => void
}

export function NotificationDetailSheet({ row, timeZone, open, onOpenChange, onDone }: NotificationDetailSheetProps) {
  const headerRef = useRef<HTMLDivElement>(null)
  /** The repair waiting for a second click. */
  const [asking, setAsking] = useState<"retry" | "sent" | "not_delivered" | null>(null)
  const retry = useRetry()
  const resolve = useResolve()
  const sending = useRef(false)
  const pending = retry.isPending || resolve.isPending
  const failure = retry.error ?? resolve.error

  useEffect(() => {
    if (!open) return
    setAsking(null)
    retry.reset()
    resolve.reset()
    // Only opening a row starts afresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, row?.id])

  async function confirm() {
    if (!row || !asking || sending.current) return
    sending.current = true
    try {
      if (asking === "retry") await retry.mutateAsync(row.id)
      else await resolve.mutateAsync({ id: row.id, outcome: asking, attempt: row.attempts })
      onOpenChange(false)
      onDone(asking === "retry" ? "Message queued to be sent again." : asking === "sent" ? "Message marked as delivered." : "Message marked as not delivered. It can now be sent again.")
    } catch {
      // The server's message is shown in the sheet.
      setAsking(null)
    } finally {
      sending.current = false
    }
  }

  const action = row ? actionFor(row) : null

  return (
    <Sheet open={open} onOpenChange={(next) => (pending ? undefined : onOpenChange(next))}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        {row ? (
          <>
            <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
              <SheetTitle className="text-lg">{eventLabel(row.event)}</SheetTitle>
              <SheetDescription>
                {row.recipient || "Unknown recipient"}
                {row.address ? ` · now ${row.address}` : ""}
              </SheetDescription>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                <NotificationChannelBadge channel={row.channel} />
                <NotificationStatusBadge status={row.status} />
              </div>
            </SheetHeader>

            <div className="flex flex-col gap-5 p-6">
              {row.error ? (
                <div className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{row.error}</div>
              ) : null}

              {row.channel === "in_app" ? null : (
                <section className="flex flex-col gap-2">
                  <h3 className="text-sm font-semibold">Latest attempt</h3>
                  {attemptNote(row) ? (
                    <p className="text-sm text-muted-foreground">{attemptNote(row)}</p>
                  ) : (
                    <>
                      <dl className="grid grid-cols-1 gap-3 rounded-lg border p-4 sm:grid-cols-2">
                        <Field label="Handed to provider">{formatInstant(row.attemptedAt, timeZone)}</Field>
                        {row.attemptedTo ? <Field label="Sent to">{row.attemptedTo}</Field> : null}
                      </dl>
                      <div className="flex flex-col gap-1 rounded-lg border bg-muted/20 p-4 text-sm">
                        {row.attemptedSubject ? <span className="font-medium">{row.attemptedSubject}</span> : null}
                        <span className="break-words whitespace-pre-line">{row.attemptedBody}</span>
                      </div>
                    </>
                  )}
                </section>
              )}

              <section className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold">{row.attemptedAt ? "Message as it would read now" : "Message"}</h3>
                <div className="flex flex-col gap-1 rounded-lg border bg-muted/20 p-4 text-sm">
                  {row.channel === "sms" ? null : <span className="font-medium">{row.message.subject}</span>}
                  <span className="whitespace-pre-line">{row.message.body}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  Shown with the wording saved now. It may have been different when this message was sent.
                </p>
              </section>

              <dl className="grid grid-cols-1 gap-3 rounded-lg border p-4 sm:grid-cols-2">
                <Field label="Created">{formatInstant(row.createdAt, timeZone)}</Field>
                <Field label="Sent">{formatInstant(row.sentAt, timeZone)}</Field>
                {row.channel === "in_app" ? <Field label="Read">{row.readAt ? formatInstant(row.readAt, timeZone) : "Unread"}</Field> : null}
                <Field label="Reference">
                  <code className="text-xs break-all">{row.id}</code>
                </Field>
                <Field label="Event key">
                  <code className="text-xs break-all">{row.eventKey}</code>
                </Field>
              </dl>

              {failure ? (
                <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {failure.message}
                </div>
              ) : null}
            </div>

            <div className="sticky bottom-0 mt-auto flex flex-col gap-3 border-t bg-popover p-4">
              {asking ? (
                <p className="text-sm">
                  {asking === "retry"
                    ? `Send this ${channelLabels[row.channel]} message again? It may be charged again.`
                    : asking === "sent"
                      ? "Mark as delivered? Do this only after checking the provider's records."
                      : "Mark as not delivered? Do this only after checking the provider's records."}
                </p>
              ) : action === "resolve" ? (
                <p className="text-xs text-muted-foreground">
                  The provider did not answer, so this message may or may not have arrived. Check its records, then record what happened.
                </p>
              ) : null}
              <div className="flex flex-wrap justify-end gap-2">
                {asking ? (
                  <>
                    <Button variant="outline" onClick={() => setAsking(null)} disabled={pending}>
                      Back
                    </Button>
                    <Button onClick={confirm} disabled={pending}>
                      {pending ? "Saving" : "Confirm"}
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                      Close
                    </Button>
                    {action === "retry" ? <Button onClick={() => setAsking("retry")}>Send again</Button> : null}
                    {action === "resolve" ? (
                      <>
                        <Button variant="outline" onClick={() => setAsking("not_delivered")}>
                          Not delivered
                        </Button>
                        <Button onClick={() => setAsking("sent")}>Delivered</Button>
                      </>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  )
}
