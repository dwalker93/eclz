"use client"

import { useEffect, useRef, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { RefreshCwIcon } from "lucide-react"

import {
  PayoutActionDialog,
  type PayoutAction,
} from "@/components/teacher-payouts/payout-action-dialogs"
import { OpenFileButton } from "@/components/files/open-file-button"
import { PayoutStatusBadge } from "@/components/teacher-payouts/payout-status-badge"
import {
  dayLabel,
  entryRuleText,
  money,
  periodText,
} from "@/hooks/payouts/payout-view"
import type { PayoutEntry } from "@/hooks/payouts/types"
import { usePayoutDetail, useRefreshPayout } from "@/hooks/payouts/use-payouts"

type Props = {
  payoutId: string | null
  onClose: () => void
  onDone: (message: string) => void
}

/** One payout with its entries and the actions its standing allows. It reads for itself, so it stays open when an action moves the payout to another tab. */
export function PayoutDetailSheet({ payoutId, onClose, onDone }: Props) {
  const headerRef = useRef<HTMLDivElement>(null)
  const [action, setAction] = useState<PayoutAction | null>(null)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(
    null
  )
  const query = usePayoutDetail(payoutId)
  const refresh = useRefreshPayout()
  // By payout: one mutation only remembers its latest call, and a second payout can be refreshed while the first still runs.
  const inFlight = useRef(new Set<string>())
  const [refreshing, setRefreshing] = useState<ReadonlySet<string>>(new Set())
  const data = query.data
  const payout = data?.payout
  // The payout on screen now, so a slow reply for another one is not shown here.
  const shown = useRef(payoutId)

  useEffect(() => {
    shown.current = payoutId
    setAction(null)
    setMessage(null)
  }, [payoutId])

  async function refreshTotals(id: string) {
    if (inFlight.current.has(id)) return
    inFlight.current.add(id)
    setRefreshing(new Set(inFlight.current))
    setMessage(null)
    try {
      const { pulledReversals: n } = await refresh.mutateAsync(id)
      if (shown.current !== id) return
      setMessage({
        error: false,
        text:
          n === 0
            ? "Totals are up to date."
            : `Totals updated: ${n} ${n === 1 ? "amount was" : "amounts were"} taken back for voided payments.`,
      })
    } catch (e) {
      if (shown.current !== id) return
      setMessage({
        error: true,
        text: e instanceof Error ? e.message : "Could not refresh the totals.",
      })
    } finally {
      inFlight.current.delete(id)
      setRefreshing(new Set(inFlight.current))
    }
  }

  return (
    <Sheet
      open={payoutId !== null}
      onOpenChange={(next) => (next ? undefined : onClose())}
    >
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        <SheetHeader
          ref={headerRef}
          tabIndex={-1}
          className="border-b p-6 pr-14 outline-none"
        >
          <SheetTitle className="text-lg">
            {payout ? payout.lecturerName : "Payout"}
          </SheetTitle>
          <SheetDescription>
            {payout
              ? periodText(payout.periodStart, payout.periodEnd)
              : "Loading the payout…"}
          </SheetDescription>
          {payout ? <PayoutStatusBadge status={payout.status} /> : null}
        </SheetHeader>

        {query.isError ? (
          <div
            role="alert"
            className="flex items-center gap-3 p-6 text-sm text-destructive"
          >
            <p>{query.error.message}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void query.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}

        {!data && !query.isError ? (
          <div className="flex flex-col gap-3 p-6">
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ) : null}

        {data && payout ? (
          <div className="flex flex-col gap-6 p-6">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border p-4 text-sm">
              <dt className="text-muted-foreground">Collected</dt>
              <dd className="text-right tabular-nums">
                {money(payout.grossCollected)}
              </dd>
              <dt className="text-muted-foreground">Commission</dt>
              <dd className="text-right tabular-nums">
                {money(payout.commissionTotal)}
              </dd>
              <dt className="font-medium">To pay</dt>
              <dd className="text-right font-medium tabular-nums">
                {money(payout.netPayable)}
              </dd>
              {data.approvedByName ? (
                <>
                  <dt className="text-muted-foreground">Approved by</dt>
                  <dd className="text-right">{data.approvedByName}</dd>
                </>
              ) : null}
              {payout.paidOn ? (
                <>
                  <dt className="text-muted-foreground">Paid on</dt>
                  <dd className="text-right">{dayLabel(payout.paidOn)}</dd>
                  <dt className="text-muted-foreground">Reference</dt>
                  <dd className="text-right break-all">
                    {payout.paymentReference}
                  </dd>
                </>
              ) : null}
            </dl>

            {payout.proofFileId ? (
              <OpenFileButton path={`/admin/payouts/${payout.id}/proof`} label="View proof of payment" />
            ) : null}

            {message ? (
              <p
                role={message.error ? "alert" : "status"}
                className={
                  message.error ? "text-sm text-destructive" : "text-sm"
                }
              >
                {message.text}
              </p>
            ) : null}

            {payout.status !== "paid" ? (
              <div className="flex flex-wrap gap-2">
                {payout.status === "draft" ? (
                  <>
                    <Button
                      onClick={() => setAction("approve")}
                      disabled={query.isFetching}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => void refreshTotals(payout.id)}
                      disabled={refreshing.has(payout.id)}
                    >
                      <RefreshCwIcon
                        data-icon="inline-start"
                        className={
                          refreshing.has(payout.id) ? "animate-spin" : undefined
                        }
                      />
                      Refresh totals
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => setAction("discard")}
                    >
                      Discard
                    </Button>
                  </>
                ) : (
                  <Button onClick={() => setAction("paid")}>Mark as paid</Button>
                )}
              </div>
            ) : null}

            <section className="flex flex-col gap-2">
              <h3 className="text-sm font-medium">
                Entries ({data.entries.length})
              </h3>
              <ul className="flex flex-col divide-y rounded-lg border">
                {data.entries.map((entry) => (
                  <EntryItem key={entry.id} entry={entry} />
                ))}
              </ul>
            </section>

            <PayoutActionDialog
              action={action}
              payout={payout}
              reading={query.isFetching}
              onClose={() => setAction(null)}
              onDone={(text, done) => {
                setAction(null)
                onDone(text)
                if (done === "discard") onClose()
              }}
            />
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function EntryItem({ entry }: { entry: PayoutEntry }) {
  const reversal = entry.entryType === "reversal"
  const warn = reversal ? "text-amber-700 dark:text-amber-400" : undefined
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 p-3 text-sm">
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          {entry.studentName ?? "Student not recorded"}
          {reversal ? (
            <Badge variant="outline" className={`rounded-full ${warn}`}>
              Reversal
            </Badge>
          ) : null}
        </span>
        <span className="text-xs text-muted-foreground">
          {[entry.studentNo, entry.courseName ?? entry.itemDescription]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span className="text-xs text-muted-foreground">
          {[
            entry.paymentReference ? `Payment ${entry.paymentReference}` : null,
            entry.paymentPaidOn ? dayLabel(entry.paymentPaidOn) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span className="text-xs text-muted-foreground">
          {entryRuleText(entry)}
        </span>
      </div>
      <div className="flex flex-col items-end tabular-nums">
        <span className={warn ?? "font-medium"}>
          {money(entry.teacherAmount)}
        </span>
        <span className="text-xs text-muted-foreground">
          from {money(entry.baseAmount)}
        </span>
      </div>
    </li>
  )
}
