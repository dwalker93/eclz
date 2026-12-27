"use client"

import Link from "next/link"

import { Badge } from "@workspace/ui/components/badge"

import { LoadState } from "@/components/billing/billing-screen"
import { instantText, money, type Billing } from "@/lib/billing"
import { useLoad } from "@/lib/use-load"

export function ReceiptList({ base, receiptHref }: { base: string; receiptHref: (receiptId: string) => string }) {
  const { data, error, reload } = useLoad<Billing>(`${base}/billing`)
  if (!data) return <LoadState error={error} onRetry={reload} />
  if (data.receipts.length === 0)
    return <p className="rounded-lg border p-4 text-sm text-muted-foreground">No receipts yet. A receipt appears once a payment is verified.</p>

  return (
    <ul className="flex flex-col divide-y rounded-lg border">
      {data.receipts.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
          <div className="flex flex-col gap-0.5">
            <p className="font-medium">{r.receiptNo}</p>
            <p className="text-muted-foreground">{instantText(r.issuedAt, data.timeZone)}</p>
          </div>
          <div className="flex items-center gap-3">
            {r.status === "void" ? <Badge variant="destructive">Void</Badge> : null}
            <span className="font-medium tabular-nums">{money(r.amount)}</span>
            <Link href={receiptHref(r.id)} target="_blank" className="underline underline-offset-4">
              Open<span className="sr-only"> receipt {r.receiptNo}</span>
            </Link>
          </div>
        </li>
      ))}
    </ul>
  )
}
