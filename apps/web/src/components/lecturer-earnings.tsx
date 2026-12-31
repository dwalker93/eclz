"use client"

import { useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"

import { LoadState } from "@/components/billing/billing-screen"
import { LecturerPage } from "@/components/school/portal-page"
import { Empty } from "@/components/school/shared"
import { dayText, money } from "@/lib/billing"
import { useLoad } from "@/lib/use-load"

type Payout = {
  id: string
  periodStart: string
  periodEnd: string
  grossCollected: string
  commissionTotal: string
  netPayable: string
  status: "approved" | "paid"
  paidOn: string | null
  paymentReference: string | null
}
type Entry = {
  id: string
  type: string
  courseName: string | null
  itemDescription: string | null
  studentNo: string | null
  studentName: string | null
  paidOn: string | null
  collected: string
  commission: string
  yours: string
}

const total = (rows: Payout[]) => (rows.reduce((sum, p) => sum + Math.round(Number(p.netPayable) * 100), 0) / 100).toFixed(2)

/** The period's end is the day after its last. */
function lastDay(end: string): string {
  const d = new Date(`${end}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 10)
}

export function LecturerEarnings() {
  return (
    <LecturerPage title="My Earnings" description="Payouts the office has approved or paid.">
      <Earnings />
    </LecturerPage>
  )
}

function Earnings() {
  const { data, error, reload } = useLoad<{ payouts: Payout[] }>("/lecturer/payouts")
  if (!data) return <LoadState error={error} onRetry={reload} />
  if (data.payouts.length === 0) return <Empty text="No payout has been approved yet." />
  const waiting = data.payouts.filter((p) => p.status === "approved")
  const paid = data.payouts.filter((p) => p.status === "paid")
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border p-4">
          <dt className="text-sm text-muted-foreground">Approved, not yet paid</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(total(waiting))}</dd>
        </div>
        <div className="rounded-lg border p-4">
          <dt className="text-sm text-muted-foreground">Paid</dt>
          <dd className="text-lg font-semibold tabular-nums">{money(total(paid))}</dd>
        </div>
      </dl>
      <ul className="flex flex-col gap-3">
        {data.payouts.map((p) => (
          <Row key={p.id} payout={p} />
        ))}
      </ul>
    </div>
  )
}

function Row({ payout }: { payout: Payout }) {
  const [open, setOpen] = useState(false)
  const period = `${dayText(payout.periodStart)} to ${dayText(lastDay(payout.periodEnd))}`
  return (
    <li className="rounded-lg border" aria-label={period}>
      <div className="flex flex-col gap-1 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium">{period}</p>
          <Badge variant={payout.status === "paid" ? "default" : "secondary"}>{payout.status === "paid" ? "Paid" : "Approved"}</Badge>
        </div>
        <p className="text-lg font-semibold tabular-nums">{money(payout.netPayable)}</p>
        <p className="text-sm text-muted-foreground">
          Collected {money(payout.grossCollected)} · Institute&apos;s commission {money(payout.commissionTotal)}
        </p>
        {payout.status === "paid" ? <p className="text-sm">{[payout.paidOn ? `Paid ${dayText(payout.paidOn)}` : "Paid", payout.paymentReference].filter(Boolean).join(" · ")}</p> : null}
        <Button size="sm" variant="outline" className="mt-2 self-start" aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} details of ${period}`} onClick={() => setOpen(!open)}>
          {open ? "Hide details" : "Details"}
        </Button>
      </div>
      {open ? <Details id={payout.id} /> : null}
    </li>
  )
}

function Details({ id }: { id: string }) {
  const { data, error, reload } = useLoad<{ entries: Entry[] }>(`/lecturer/payouts/${id}/statement`)
  if (!data)
    return (
      <div className="border-t p-4">
        <LoadState error={error} onRetry={reload} />
      </div>
    )
  if (data.entries.length === 0) return <p className="border-t p-4 text-sm text-muted-foreground">There are no lines for this payout.</p>
  return (
    <ul className="divide-y border-t">
      {data.entries.map((e) => (
        <li key={e.id} className="flex flex-wrap justify-between gap-2 px-4 py-2 text-sm">
          <div className="min-w-0">
            <p className="break-words">
              {[e.courseName ?? e.itemDescription ?? "Payment", e.type === "reversal" ? "Reversed" : null].filter(Boolean).join(" · ")}
            </p>
            <p className="text-muted-foreground">{[e.studentName, e.studentNo, e.paidOn ? dayText(e.paidOn) : null].filter(Boolean).join(" · ")}</p>
          </div>
          <div className="text-right tabular-nums">
            <p>{money(e.yours)}</p>
            <p className="text-muted-foreground">of {money(e.collected)}</p>
          </div>
        </li>
      ))}
    </ul>
  )
}
