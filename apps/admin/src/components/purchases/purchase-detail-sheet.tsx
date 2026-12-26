"use client"

import { useRef, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"

import {
  HandoverBadge,
  PurchaseChannelBadge,
  PurchaseStatusBadge,
} from "@/components/purchases/purchase-status-badge"
import { readSinceOpened } from "@/hooks/detail-read"
import { dayLabel, money } from "@/hooks/payouts/payout-view"
import { handoverState, whenText } from "@/hooks/purchases/purchase-view"
import type { PurchaseDetail } from "@/hooks/purchases/types"
import { useCancelPurchase, useHandOver, usePurchaseDetail } from "@/hooks/purchases/use-purchases"

type Props = {
  purchaseId: string | null
  onClose: () => void
  onDone: (message: string) => void
}

/** One purchase, with the handover or cancellation its standing allows. */
export function PurchaseDetailSheet({ purchaseId, onClose, onDone }: Props) {
  const headerRef = useRef<HTMLDivElement>(null)
  const query = usePurchaseDetail(purchaseId)
  const purchase = readSinceOpened(query)

  return (
    <Sheet open={purchaseId !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
          <SheetTitle className="text-lg">{purchase ? purchase.contentTitle : "Purchase"}</SheetTitle>
          <SheetDescription>
            {purchase ? `${purchase.studentName} · ${purchase.studentNo}` : "Details of the purchase"}
          </SheetDescription>
        </SheetHeader>
        {query.isError ? (
          <div role="alert" className="flex items-center gap-3 p-6 text-sm text-destructive">
            <p>{query.error.message}</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        {purchase ? (
          // Keyed so that a confirmation or an error never carries to another purchase.
          <Body key={purchase.id} purchase={purchase} onDone={onDone} />
        ) : query.isError ? null : (
          <div className="p-6">
            <Skeleton className="h-32 w-full" />
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Body({ purchase, onDone }: { purchase: PurchaseDetail; onDone: (message: string) => void }) {
  const [asking, setAsking] = useState<"hand" | "cancel" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const handOver = useHandOver()
  const cancel = useCancelPurchase()
  const busy = handOver.isPending || cancel.isPending

  async function confirm() {
    if (!asking || busy) return
    setError(null)
    try {
      await (asking === "hand" ? handOver : cancel).mutateAsync(purchase.id)
      onDone(
        asking === "hand"
          ? `${purchase.contentTitle} handed over to ${purchase.studentName}.`
          : "Purchase cancelled, with its invoice."
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : "That did not work.")
    }
    setAsking(null)
  }

  const rows: [string, string][] = [
    ["Price", money(purchase.price)],
    ["Branch", purchase.branchName],
    ["Bought", whenText(purchase.purchasedAt, purchase.timeZone)],
    [
      "Invoice",
      purchase.invoiceStatus
        ? `${purchase.invoiceStatus}${purchase.invoiceDueDate ? `, due ${dayLabel(purchase.invoiceDueDate)}` : ""}`
        : "None",
    ],
    ...(purchase.handedOverAt
      ? ([
          [
            "Handed over",
            `${whenText(purchase.handedOverAt, purchase.timeZone)} by ${purchase.handedOverByName ?? "staff"}`,
          ],
        ] as [string, string][])
      : []),
  ]

  return (
    <div className="flex flex-col gap-5 p-6 text-sm">
      <div className="flex flex-wrap gap-2">
        <PurchaseStatusBadge status={purchase.status} />
        <PurchaseChannelBadge channel={purchase.channel} />
        <HandoverBadge state={handoverState(purchase)} />
      </div>

      {purchase.paymentReversed ? (
        <p role="status" className="rounded-lg border border-red-600/30 bg-red-500/10 px-3 py-2">
          A payment for this was voided after the book was handed over. Follow it up with the student: the invoice
          is not fully paid.
        </p>
      ) : null}

      <dl className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}

      {asking ? (
        <div role="group" aria-label="Confirm" className="flex flex-col gap-3 rounded-lg border p-3">
          <p>
            {asking === "hand"
              ? "Record that the book has been given to the student now? This cannot be undone."
              : "Cancel this purchase and its invoice? This cannot be undone."}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant={asking === "cancel" ? "destructive" : "default"} disabled={busy} onClick={() => void confirm()}>
              {asking === "hand" ? "Yes, hand over" : "Yes, cancel it"}
            </Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(null)}>
              No
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-2">
          {purchase.canHandOver ? (
            <Button size="sm" onClick={() => setAsking("hand")}>
              Hand over
            </Button>
          ) : null}
          {purchase.canCancel ? (
            <Button size="sm" variant="outline" onClick={() => setAsking("cancel")}>
              Cancel purchase
            </Button>
          ) : null}
        </div>
      )}
    </div>
  )
}
