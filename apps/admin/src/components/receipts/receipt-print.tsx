"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { QrCode } from "@workspace/ui/components/qr-code"
import { verifyLink } from "@/lib/verify-link"
import { PrinterIcon } from "lucide-react"

import { formatInstant, formatMoney, itemText } from "@/hooks/payments/payment-view"
import { dayLabel } from "@/hooks/payouts/payout-view"
import { useReceipt } from "@/hooks/receipts/use-receipts"
import { paymentMethodLabels } from "@/lib/payments-data"

/**
 * One receipt on a white sheet, for paper or "Save as PDF". It keeps its own black-on-white colours whatever the theme, and a voided receipt is
 * marked VOID across the sheet.
 */
export function ReceiptPrint({ path }: { path: string | null }) {
  const query = useReceipt(path)
  const receipt = query.data
  // True from a fresh read until that print is over. Without it the receipt is left off the paper: the copy on screen may be out of date.
  const [printable, setPrintable] = useState(false)

  // Runs once the newly read receipt is on the screen.
  useEffect(() => {
    if (!printable) return
    const over = () => setPrintable(false)
    window.addEventListener("afterprint", over)
    window.print()
    return () => window.removeEventListener("afterprint", over)
  }, [printable])

  // Read again first: it may have been voided since the page was opened. A failed read shows the error instead, and nothing is printed.
  async function print() {
    setPrintable(false)
    const fresh = await query.refetch()
    if (!fresh.isError) setPrintable(true)
  }

  if (!path) return <p role="alert" className="p-6 text-sm">No receipt was asked for.</p>
  if (query.isError)
    return (
      <div role="alert" className="flex items-center gap-3 p-6 text-sm text-destructive">
        <p>{query.error.message}</p>
        <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
          Try again
        </Button>
      </div>
    )
  if (!receipt) return <p role="status" className="p-6 text-sm">Loading the receipt…</p>

  const rows: [string, string][] = [
    ["Date", formatInstant(receipt.issuedAt, receipt.timeZone)],
    ["Received from", `${receipt.studentName} (${receipt.studentNo})`],
    ["Method", [paymentMethodLabels[receipt.methodType], receipt.bankName].filter(Boolean).join(" · ")],
    ...(receipt.referenceNo ? ([["Reference", receipt.referenceNo]] as [string, string][]) : []),
    ...(receipt.paidOn ? ([["Paid on", dayLabel(receipt.paidOn)]] as [string, string][]) : []),
  ]

  const checkLink = verifyLink(process.env.NEXT_PUBLIC_PORTAL_URL, receipt.verificationCode)

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 print:max-w-none print:p-0">
      <div className="flex justify-end print:hidden">
        <Button onClick={() => void print()} disabled={query.isFetching}>
          <PrinterIcon data-icon="inline-start" />
          Print or save as PDF
        </Button>
      </div>

      {printable ? null : <p className="hidden print:block">To print this receipt, use the “Print or save as PDF” button on the page.</p>}
      <article className={`relative overflow-hidden rounded-lg border border-neutral-300 bg-white p-8 text-sm text-black print:border-0 print:p-0 ${printable ? "" : "print:hidden"}`}>
        {receipt.status === "void" ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-center text-[9rem] font-black text-red-600/20 -rotate-24 select-none [print-color-adjust:exact]"
          >
            VOID
          </span>
        ) : null}

        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-neutral-300 pb-4">
          <div>
            <p className="text-lg font-semibold">{receipt.organizationName}</p>
            <p>{receipt.branchName}</p>
            {receipt.branchAddress ? <p className="whitespace-pre-line">{receipt.branchAddress}</p> : null}
            {receipt.branchPhone ? <p>{receipt.branchPhone}</p> : null}
          </div>
          <div className="text-right">
            <h1 className="text-lg font-semibold">Payment receipt</h1>
            <p className="font-mono">{receipt.receiptNo}</p>
          </div>
        </header>

        {receipt.status === "void" ? (
          <p role="status" className="mt-4 border-2 border-red-700 px-3 py-2 font-semibold text-red-700">
            VOID. This receipt is not proof of payment. Voided {formatInstant(receipt.voidedAt, receipt.timeZone)}.
          </p>
        ) : null}

        <dl className="mt-4 grid grid-cols-[8rem_1fr] gap-x-4 gap-y-1">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-neutral-600">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>

        <table className="mt-6 w-full border-collapse">
          <thead>
            <tr className="border-y border-neutral-300 text-left">
              <th className="py-2 font-medium">Paid for</th>
              <th className="py-2 text-right font-medium">Amount</th>
            </tr>
          </thead>
          <tbody>
            {receipt.lines.map((l, i) => (
              <tr key={i} className="border-b border-neutral-200">
                <td className="py-2 pr-4">{itemText(l)}</td>
                <td className="py-2 text-right tabular-nums">{formatMoney(l.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="text-base font-semibold">
              <td className="py-3">Total received</td>
              <td className="py-3 text-right tabular-nums">{formatMoney(receipt.amount)}</td>
            </tr>
          </tfoot>
        </table>

        <footer className="mt-8 flex flex-col gap-1 text-xs text-neutral-600">
          {receipt.verifiedByName ? <p>Received and verified by {receipt.verifiedByName}</p> : null}
          <div className="mt-2 flex items-center gap-3">
            {checkLink ? <QrCode value={checkLink} label="Scan to check this receipt" className="size-24 shrink-0" /> : null}
            <div className="min-w-0 break-all">
              <p>
                Verification code: <span className="font-mono">{receipt.verificationCode}</span>
              </p>
              {checkLink ? <p>Check this receipt at {checkLink}</p> : null}
            </div>
          </div>
        </footer>
      </article>
    </div>
  )
}
