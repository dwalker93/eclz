"use client"

import { useState } from "react"

import Link from "next/link"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardContent, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Skeleton } from "@workspace/ui/components/skeleton"

import { PaymentDialog } from "@/components/billing/payment-dialog"
import {
  balanceOf,
  blockedReason,
  dayText,
  instantText,
  invoiceStatusText,
  itemText,
  methodText,
  money,
  paymentStatusText,
  type Billing,
  type Invoice,
  type Payment,
} from "@/lib/billing"
import { useLoad } from "@/lib/use-load"

export function LoadState({ error, onRetry }: { error?: string; onRetry: () => void }) {
  if (!error) return <Skeleton className="h-48 w-full" />
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border p-4 text-sm text-destructive">
      <p>{error}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

/** One student's money: what is due, the invoices, and the payments made. `base` reads it; `receiptHref` opens a receipt. */
export function BillingScreen({ base, uploadBase, receiptHref }: { base: string; uploadBase: string; receiptHref: (receiptId: string) => string }) {
  const { data, error, reload } = useLoad<Billing>(`${base}/billing`)
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  if (!data) return <LoadState error={error} onRetry={reload} />
  const blocked = blockedReason(data)

  return (
    <div className="flex flex-col gap-6">
      {notice ? (
        <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
          {notice}
        </p>
      ) : null}

      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-sm text-muted-foreground">
              Due for {data.student.fullName} ({data.student.studentNo})
            </p>
            <p className="text-3xl font-semibold tabular-nums">{money(data.outstanding)}</p>
            {data.waiting > 0 ? (
              <p className="text-sm text-muted-foreground">
                {data.waiting} {data.waiting === 1 ? "payment is" : "payments are"} waiting to be checked and not yet taken off.
              </p>
            ) : null}
          </div>
          <div className="flex flex-col items-start gap-1 sm:items-end">
            <Button
              onClick={() => {
                setNotice(null)
                setSending(true)
              }}
              disabled={blocked !== null}
            >
              Send a bank transfer
            </Button>
            {blocked ? <p className="max-w-xs text-xs text-muted-foreground sm:text-right">{blocked}</p> : null}
          </div>
        </CardContent>
      </Card>

      <section aria-labelledby="invoices" className="flex flex-col gap-3">
        <h2 id="invoices" className="text-lg font-semibold">
          Invoices
        </h2>
        {data.invoices.length === 0 ? <Empty text="No invoices yet." /> : data.invoices.map((i) => <InvoiceCard key={i.id} invoice={i} />)}
      </section>

      <section aria-labelledby="payments" className="flex flex-col gap-3">
        <h2 id="payments" className="text-lg font-semibold">
          Payments
        </h2>
        {data.payments.length === 0 ? (
          <Empty text="No payments yet." />
        ) : (
          <ul className="flex flex-col divide-y rounded-lg border">
            {data.payments.map((p) => (
              <PaymentRowItem key={p.id} payment={p} billing={data} receiptHref={receiptHref} />
            ))}
          </ul>
        )}
      </section>

      <PaymentDialog
        billing={data}
        base={base}
        uploadBase={uploadBase}
        open={sending}
        onOpenChange={setSending}
        onSent={(message) => {
          setNotice(message)
          reload()
        }}
      />
    </div>
  )
}

const Empty = ({ text }: { text: string }) => <p className="rounded-lg border p-4 text-sm text-muted-foreground">{text}</p>

function InvoiceCard({ invoice }: { invoice: Invoice }) {
  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="text-base">
          {invoice.branchName} · issued {dayText(invoice.issuedOn)}
        </CardTitle>
        <Badge variant={invoice.status === "overdue" ? "destructive" : "outline"}>{invoiceStatusText[invoice.status]}</Badge>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <ul className="flex flex-col gap-1">
          {invoice.items.map((item, n) => (
            <li key={n} className="flex justify-between gap-3">
              <span className="break-words">{itemText(item)}</span>
              <span className="shrink-0 tabular-nums">{money(item.amount)}</span>
            </li>
          ))}
        </ul>
        {invoice.installments.length > 0 ? (
          <ul aria-label="Installments" className="flex flex-col gap-1 border-t pt-2 text-muted-foreground">
            {invoice.installments.map((i) => (
              <li key={i.seq} className="flex justify-between gap-3">
                <span>
                  Installment {i.seq} · due {dayText(i.dueDate)}
                  {i.status === "paid" ? " · paid" : i.status === "overdue" ? " · overdue" : ""}
                </span>
                <span className="shrink-0 tabular-nums">{money(i.amount)}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <dl className="flex flex-wrap gap-x-6 gap-y-1 border-t pt-2">
          {[
            ["Due date", dayText(invoice.dueDate)],
            ["Total", money(invoice.total)],
            ["Paid", money(invoice.amountPaid)],
            ["Balance", money(balanceOf(invoice))],
          ].map(([label, value]) => (
            <div key={label} className="flex gap-1.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  )
}

function PaymentRowItem({ payment, billing, receiptHref }: { payment: Payment; billing: Billing; receiptHref: (id: string) => string }) {
  const receipt = billing.receipts.find((r) => r.paymentId === payment.id)
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm">
      <div className="flex min-w-0 flex-col gap-0.5">
        <p className="font-medium tabular-nums">{money(payment.amount)}</p>
        <p className="text-muted-foreground">
          {[methodText[payment.methodType], payment.bankName, payment.branchName].filter(Boolean).join(" · ")}
        </p>
        <p className="break-all text-muted-foreground">
          Sent {instantText(payment.submittedAt, billing.timeZone)}
          {payment.referenceNo ? ` · reference ${payment.referenceNo}` : ""}
        </p>
        {payment.status === "rejected" && payment.rejectionReason ? <p className="text-destructive">Reason: {payment.rejectionReason}</p> : null}
      </div>
      <div className="flex flex-col items-end gap-1">
        <Badge variant={payment.status === "rejected" ? "destructive" : "outline"}>{paymentStatusText[payment.status]}</Badge>
        {receipt ? (
          <Link href={receiptHref(receipt.id)} target="_blank" className="underline underline-offset-4">
            Receipt {receipt.receiptNo}
          </Link>
        ) : null}
      </div>
    </li>
  )
}
