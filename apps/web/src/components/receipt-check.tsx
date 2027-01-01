"use client"

import { useRouter } from "next/navigation"
import { useState, type FormEvent } from "react"

import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"

import { LoadState } from "@/components/billing/billing-screen"
import { Details } from "@/components/school/details"
import { dayText, money } from "@/lib/billing"
import { codeFrom, verifyPath, type PublicReceipt } from "@/lib/receipt-check"
import { useLoad } from "@/lib/use-load"

export function ReceiptCheck({ code }: { code?: string }) {
  // Counts repeat checks of the code on show: a receipt can be cancelled between two of them.
  const [again, setAgain] = useState(0)

  return (
    <>
      <header className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold">Check a receipt</h1>
        <p className="text-sm text-muted-foreground">Enter the verification code printed at the bottom of a payment receipt.</p>
      </header>
      <CodeForm code={code} onSame={() => setAgain((n) => n + 1)} />
      {code ? <Result key={again} code={code} /> : null}
    </>
  )
}

function CodeForm({ code, onSame }: { code?: string; onSame: () => void }) {
  const router = useRouter()
  const [value, setValue] = useState(code ?? "")
  const [problem, setProblem] = useState<string | null>(null)

  function submit(e: FormEvent) {
    e.preventDefault()
    const found = codeFrom(value)
    if (!found) return setProblem("Enter the code as it is printed.")
    setProblem(null)
    // Going to the page already open would read nothing new. A fresh result starts from loading and asks the server again.
    if (found === code) return onSame()
    router.push(verifyPath(found))
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-2">
      <Label htmlFor="receipt-code">Verification code</Label>
      <Input id="receipt-code" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={300} value={value} onChange={(e) => setValue(e.target.value)} className="font-mono" />
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <Button type="submit" className="self-start">
        Check
      </Button>
    </form>
  )
}

const OTHER = {
  cancelled: ["Cancelled", "This receipt was cancelled by the institute. It is not proof of payment."],
  not_found: ["Not recognised", "No receipt has this code. Check that every character is typed as printed, including capitals."],
  unconfirmed: ["Could not be confirmed", "The institute's records do not match what was signed for this receipt. Contact the institute before relying on it."],
} as const

function Result({ code }: { code: string }) {
  const { data, error, reload } = useLoad<PublicReceipt>(`/public/receipts/${encodeURIComponent(code)}`)
  if (!data) return <LoadState error={error} onRetry={reload} />
  return (
    <section role="status" aria-label="Result" className="flex flex-col gap-3">
      {data.status === "genuine" ? (
        <>
          <div>
            <h2 className="text-xl font-semibold">Genuine receipt</h2>
            <p className="text-sm text-muted-foreground">Compare these with the receipt you are holding.</p>
          </div>
          <Details
            rows={[
              ["Issued by", `${data.organizationName}, ${data.branchName}`],
              ["Receipt number", data.receiptNo],
              ["Amount", money(data.amount)],
              ["Date", dayText(data.date)],
              ["Student", data.student],
            ]}
          />
        </>
      ) : (
        <div className="rounded-lg border p-4">
          <h2 className="text-xl font-semibold">{OTHER[data.status][0]}</h2>
          <p className="text-sm">{OTHER[data.status][1]}</p>
        </div>
      )}
    </section>
  )
}
