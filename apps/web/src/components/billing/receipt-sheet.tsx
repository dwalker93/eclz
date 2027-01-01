"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { QrCode } from "@workspace/ui/components/qr-code"

import { LoadState } from "@/components/billing/billing-screen"
import { dayText, instantText, itemText, methodText, money } from "@/lib/billing"
import { api } from "@/lib/api-client"
import { verifyPath } from "@/lib/receipt-check"
import { useLoad } from "@/lib/use-load"

type Receipt = {
  receiptNo: string
  status: "issued" | "void"
  issuedAt: string
  voidedAt: string | null
  verificationCode: string
  amount: string
  methodType: "bank_transfer" | "cash" | "gateway"
  bankName: string | null
  referenceNo: string | null
  paidOn: string | null
  studentName: string
  studentNo: string
  organizationName: string
  timeZone: string
  branchName: string
  branchAddress: string | null
  branchPhone: string | null
  verifiedByName: string | null
  lines: { amount: string; description: string | null; kind: string; dueDate: string }[]
}

/** One receipt on a white sheet, for paper or "Save as PDF". It stays black on white in any theme, and a voided one says so across the sheet. */
export function ReceiptSheet({ path }: { path: string | null }) {
  const { data: opened, error, reload } = useLoad<Receipt>(path)
  const [reread, setReread] = useState<{ path: string; data: Receipt } | null>(null)
  const [printError, setPrintError] = useState<string | null>(null)
  const [reading, setReading] = useState(false)
  // True from a fresh read until that print is over. Without it the receipt is left off the paper: the copy on screen may be out of date.
  const [printable, setPrintable] = useState(false)
  const receipt = reread && reread.path === path ? reread.data : opened

  // Runs once the newly read receipt is on the screen.
  useEffect(() => {
    if (!printable) return
    const over = () => setPrintable(false)
    window.addEventListener("afterprint", over)
    window.print()
    return () => window.removeEventListener("afterprint", over)
  }, [printable])

  // Read again first: it may have been voided since the page was opened. Nothing is printed when the read fails.
  async function print(from: string) {
    setReading(true)
    setPrintError(null)
    setPrintable(false)
    try {
      setReread({ path: from, data: await api<Receipt>(from) })
      setPrintable(true)
    } catch (e) {
      setPrintError(e instanceof Error ? e.message : "Could not load this.")
    } finally {
      setReading(false)
    }
  }

  if (!path) return <p role="alert" className="p-6 text-sm">No receipt was asked for.</p>
  if (!receipt)
    return (
      <div className="p-6">
        <LoadState error={error} onRetry={reload} />
      </div>
    )

  const rows = [
    ["Date", instantText(receipt.issuedAt, receipt.timeZone)],
    ["Received from", `${receipt.studentName} (${receipt.studentNo})`],
    ["Method", [methodText[receipt.methodType], receipt.bankName].filter(Boolean).join(" · ")],
    ...(receipt.referenceNo ? [["Reference", receipt.referenceNo]] : []),
    ...(receipt.paidOn ? [["Paid on", dayText(receipt.paidOn)]] : []),
  ]

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-col gap-4 p-4 print:max-w-none print:p-0">
      <div className="flex flex-wrap items-center justify-end gap-3 print:hidden">
        {printError ? (
          <p role="alert" className="text-sm text-destructive">
            {printError}
          </p>
        ) : null}
        <Button disabled={reading} onClick={() => void print(path)}>Print or save as PDF</Button>
      </div>
      {printable ? null : <p className="hidden print:block">To print this receipt, use the “Print or save as PDF” button on the page.</p>}
      <article className={`relative overflow-hidden rounded-lg border border-neutral-300 bg-white p-6 text-sm text-black sm:p-8 print:border-0 print:p-0 ${printable ? "" : "print:hidden"}`}>
        {receipt.status === "void" ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex -rotate-24 items-center justify-center text-[7rem] font-black text-red-600/20 select-none sm:text-[9rem] [print-color-adjust:exact]"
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
            VOID. This receipt is not proof of payment. Voided {instantText(receipt.voidedAt, receipt.timeZone)}.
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
                <td className="py-2 text-right tabular-nums">{money(l.amount)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="text-base font-semibold">
              <td className="py-3">Total received</td>
              <td className="py-3 text-right tabular-nums">{money(receipt.amount)}</td>
            </tr>
          </tfoot>
        </table>
        <footer className="mt-8 flex flex-col gap-1 text-xs text-neutral-600">
          {receipt.verifiedByName ? <p>Received and verified by {receipt.verifiedByName}</p> : null}
          <VerifyNote code={receipt.verificationCode} link={`${window.location.origin}${verifyPath(receipt.verificationCode)}`} />
        </footer>
      </article>
    </main>
  )
}

/** How someone holding the paper checks it. The sheet is only drawn once the receipt is read, in the browser, so the address is this portal's own. */
function VerifyNote({ code, link }: { code: string; link: string }) {
  return (
    <div className="mt-2 flex items-center gap-3">
      <QrCode value={link} label="Scan to check this receipt" className="size-24 shrink-0" />
      <div className="min-w-0 break-all">
        <p>
          Verification code: <span className="font-mono">{code}</span>
        </p>
        <p>Check this receipt at {link}</p>
      </div>
    </div>
  )
}
