"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Card } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import { RefreshCwIcon, ShieldAlertIcon } from "lucide-react"

import { PaymentMethodLabel } from "@/components/payments/payment-method-label"
import { ReceiptDetailSheet } from "@/components/receipts/receipt-detail-sheet"
import { ReceiptStatusBadge } from "@/components/receipts/receipt-status-badge"
import { formatInstant, formatMoney } from "@/hooks/payments/payment-view"
import { accessState } from "@/hooks/payouts/payout-view"
import {
  emptyFilters,
  isFiltered,
  pageCount,
  rangeIsReversed,
  RECEIPT_SEARCH_MAX,
  shownRange,
  statusLabels,
} from "@/hooks/receipts/receipt-view"
import type { ReceiptFilters } from "@/hooks/receipts/types"
import { useReceiptList } from "@/hooks/receipts/use-receipts"

const statusOptions = [
  { value: "all", label: "All statuses" },
  ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
]

/** Receipts from the server. They are issued when a payment is verified and voided when that payment is voided. */
export function ReceiptDirectory() {
  const [filters, setFilters] = useState<ReceiptFilters>(emptyFilters)
  const [input, setInput] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => {
      setFilters((f) => (f.search === input.trim() ? f : { ...f, search: input.trim(), page: 0 }))
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const reversedRange = rangeIsReversed(filters.from, filters.to)
  const query = useReceiptList(filters, !reversedRange)
  // Rows are shown only for an answer to the current question.
  const data = !reversedRange && !query.isPlaceholderData ? query.data : undefined
  const total = data?.total ?? 0
  const range = data ? shownRange(filters.page, data.receipts.length, total) : null

  // A page past the end (a row left the filter) falls back to the last one.
  useEffect(() => {
    if (data && filters.page > pageCount(data.total) - 1)
      setFilters((f) => ({ ...f, page: pageCount(data.total) - 1 }))
  }, [data, filters.page])

  const set = <K extends keyof ReceiptFilters>(key: K, value: ReceiptFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value, page: 0 }))

  const selects = [
    { key: "status", label: "Status", options: statusOptions },
    {
      key: "branchId",
      label: "Branch",
      options: [
        { value: "all", label: "All branches" },
        ...(query.data?.branches.map((b) => ({ value: b.id, label: b.name })) ?? []),
      ],
    },
  ] as const

  const heading = (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold tracking-tight">Receipts</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        A receipt is issued when a payment is verified. To void one, void its payment on the Payments screen.
      </p>
    </div>
  )

  if (accessState(query.error) === "forbidden") {
    return (
      <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-6">
          {heading}
          <Card className="py-0">
            <div role="status" className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <ShieldAlertIcon className="size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-base font-medium">You do not have permission</p>
              <p className="max-w-md text-sm text-muted-foreground">Receipts need the “verify payments” permission.</p>
            </div>
          </Card>
        </div>
      </main>
    )
  }

  const cards = [
    { label: "Receipts", value: data?.summary.total },
    { label: "Issued", value: data?.summary.issued },
    { label: "Void", value: data?.summary.voided },
    { label: "Issued value", value: data ? formatMoney(data.summary.issuedValue) : undefined },
  ]

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        {heading}

        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {cards.map((c) => (
            <Card key={c.label} className="gap-1 px-4 py-4">
              <dt className="text-sm text-muted-foreground">{c.label}</dt>
              <dd className="text-xl font-semibold tabular-nums sm:text-2xl">{c.value ?? "—"}</dd>
            </Card>
          ))}
        </dl>

        <Card className="gap-0 py-0">
          <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3 sm:px-6">
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor="receipt-search">Search</Label>
              <Input
                id="receipt-search"
                type="search"
                value={input}
                maxLength={RECEIPT_SEARCH_MAX}
                placeholder="Receipt number, student or reference"
                onChange={(e) => setInput(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="receipt-from">Issued from</Label>
              <Input id="receipt-from" type="date" value={filters.from} onChange={(e) => set("from", e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="receipt-to">to</Label>
              <Input id="receipt-to" type="date" value={filters.to} onChange={(e) => set("to", e.target.value)} />
            </div>
            {selects.map((s) => (
              <Select
                key={s.key}
                items={[...s.options]}
                value={filters[s.key]}
                onValueChange={(v) => set(s.key, (v ?? "all") as never)}
              >
                <SelectTrigger aria-label={s.label} className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {s.options.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ))}
            {isFiltered(filters) || input ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setInput("")
                  setFilters(emptyFilters)
                }}
              >
                Clear
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              disabled={query.isFetching || reversedRange}
              onClick={() => void query.refetch()}
            >
              <RefreshCwIcon data-icon="inline-start" className={query.isFetching ? "animate-spin" : undefined} />
              Refresh
            </Button>
          </div>

          {reversedRange ? (
            <p role="alert" className="px-4 py-3 text-sm text-destructive sm:px-6">
              The first day of the range is after the last.
            </p>
          ) : null}
          {query.isError ? (
            <div role="alert" className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6">
              <p>{query.error.message}</p>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4 sm:pl-6">Receipt</TableHead>
                <TableHead>Student</TableHead>
                <TableHead>Issued</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead>Method</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.receipts.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="pl-4 sm:pl-6">
                    <span className="block font-medium">{r.receiptNo}</span>
                    <span className="block text-xs text-muted-foreground">{r.branchName}</span>
                  </TableCell>
                  <TableCell>
                    <span className="block">{r.studentName}</span>
                    <span className="block text-xs text-muted-foreground">{r.studentNo}</span>
                  </TableCell>
                  <TableCell>{formatInstant(r.issuedAt, data.timeZone)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatMoney(r.amount)}</TableCell>
                  <TableCell>
                    <PaymentMethodLabel method={r.methodType} />
                  </TableCell>
                  <TableCell>
                    <ReceiptStatusBadge status={r.status} />
                  </TableCell>
                  <TableCell className="pr-4 text-right sm:pr-6">
                    <Button variant="ghost" size="sm" onClick={() => setOpenId(r.id)} aria-label={`Open ${r.receiptNo}`}>
                      Open
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!data && !query.isError && !reversedRange ? (
                <TableRow>
                  <TableCell colSpan={7} className="p-4">
                    <Skeleton className="h-8 w-full" />
                  </TableCell>
                </TableRow>
              ) : null}
              {data && data.receipts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 text-center text-muted-foreground">
                    {isFiltered(filters) ? "No receipts match the search and filters." : "No receipts yet."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm sm:px-6">
            <p className="text-muted-foreground">
              {range ? `Showing ${range.from}–${range.to} of ${range.total}` : data ? "No receipts to show" : ""}
            </p>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!data || filters.page === 0}
                onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!data || filters.page >= pageCount(total) - 1}
                onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}
              >
                Next
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <ReceiptDetailSheet receiptId={openId} onClose={() => setOpenId(null)} />
    </main>
  )
}
