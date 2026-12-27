"use client"

import { useRef } from "react"

import { Button, buttonVariants } from "@workspace/ui/components/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { PrinterIcon, ShieldCheckIcon } from "lucide-react"

import { PaymentMethodLabel } from "@/components/payments/payment-method-label"
import { ReceiptStatusBadge } from "@/components/receipts/receipt-status-badge"
import { formatInstant, formatMoney, itemText } from "@/hooks/payments/payment-view"
import { dayLabel } from "@/hooks/payouts/payout-view"
import { checkText, printHref } from "@/hooks/receipts/receipt-view"
import type { ReceiptDetail } from "@/hooks/receipts/types"
import { useCheckReceipt, useReceipt } from "@/hooks/receipts/use-receipts"

export function ReceiptDetailSheet({ receiptId, onClose }: { receiptId: string | null; onClose: () => void }) {
  const headerRef = useRef<HTMLDivElement>(null)
  const query = useReceipt(receiptId ? `/admin/receipts/${receiptId}` : null)
  // Only what was read since this receipt was opened: a kept copy may be from before it was voided.
  const receipt = query.isFetchedAfterMount && !query.isError ? query.data : undefined

  return (
    <Sheet open={receiptId !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetContent
        side="right"
        initialFocus={headerRef}
        className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-lg"
      >
        <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
          <SheetTitle className="text-lg">{receipt ? receipt.receiptNo : "Receipt"}</SheetTitle>
          <SheetDescription>
            {receipt ? `${receipt.studentName} · ${receipt.studentNo}` : "Details of the receipt"}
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
        {receipt ? (
          // Keyed so that a signature result never carries to another receipt, or past a change of status.
          <Body key={`${receipt.id}:${receipt.status}`} receipt={receipt} />
        ) : query.isError ? null : (
          <div className="p-6">
            <Skeleton className="h-32 w-full" />
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[7rem_1fr] gap-x-4 gap-y-2">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="break-words">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

function Body({ receipt }: { receipt: ReceiptDetail }) {
  const check = useCheckReceipt()

  return (
    <div className="flex flex-col gap-5 p-6 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ReceiptStatusBadge status={receipt.status} />
        <span className="text-xl font-semibold tabular-nums">{formatMoney(receipt.amount)}</span>
      </div>

      {receipt.status === "void" ? (
        <p role="status" className="rounded-lg border border-red-600/30 bg-red-500/10 px-3 py-2">
          Voided {formatInstant(receipt.voidedAt, receipt.timeZone)}
          {receipt.voidReason ? `: ${receipt.voidReason}` : ""}
        </p>
      ) : null}

      <Rows
        rows={[
          ["Issued", formatInstant(receipt.issuedAt, receipt.timeZone)],
          ["Branch", receipt.branchName],
          ["Verified by", receipt.verifiedByName ?? "—"],
        ]}
      />

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">Payment</h3>
        <Rows
          rows={[
            ["Method", <PaymentMethodLabel key="m" method={receipt.methodType} />],
            ...(receipt.bankName ? ([["Bank", receipt.bankName]] as [string, string][]) : []),
            ["Reference", receipt.referenceNo ?? "—"],
            ["Paid on", receipt.paidOn ? dayLabel(receipt.paidOn) : "—"],
          ]}
        />
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="font-medium">Paid for</h3>
        <ul className="divide-y rounded-lg border">
          {receipt.lines.map((l, i) => (
            <li key={i} className="flex items-start justify-between gap-3 px-3 py-2">
              <span>{itemText(l)}</span>
              <span className="shrink-0 tabular-nums">{formatMoney(l.amount)}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="flex flex-wrap gap-2">
        <a href={printHref({ receiptId: receipt.id })} target="_blank" rel="noopener" className={buttonVariants({ size: "sm" })}>
          <PrinterIcon data-icon="inline-start" />
          Print
        </a>
        <Button size="sm" variant="outline" disabled={check.isPending} onClick={() => check.mutate(receipt.id)}>
          <ShieldCheckIcon data-icon="inline-start" />
          Check signature
        </Button>
      </div>

      {check.data ? (
        <p role="status" className={check.data.valid ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}>
          {checkText(check.data)}
        </p>
      ) : null}
      {check.isError ? (
        <p role="alert" className="text-destructive">
          {check.error.message}
        </p>
      ) : null}
    </div>
  )
}
