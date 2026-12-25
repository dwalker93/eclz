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
import { PlusIcon, RefreshCwIcon, ShieldAlertIcon, XIcon } from "lucide-react"

import { PurchaseDetailSheet } from "@/components/purchases/purchase-detail-sheet"
import { PurchaseSaleDialog } from "@/components/purchases/purchase-sale-dialog"
import { HandoverBadge, PurchaseStatusBadge } from "@/components/purchases/purchase-status-badge"
import { accessState, money } from "@/hooks/payouts/payout-view"
import {
  channelLabels,
  emptyFilters,
  handoverLabels,
  handoverState,
  isFiltered,
  pageCount,
  PURCHASE_SEARCH_MAX,
  rangeIsReversed,
  shownRange,
  statusLabels,
  whenText,
} from "@/hooks/purchases/purchase-view"
import type { PurchaseFilters } from "@/hooks/purchases/types"
import { usePurchaseList, useSaleOptions } from "@/hooks/purchases/use-purchases"

const labelled = (labels: Record<string, string>, all: string) => [
  { value: "all", label: all },
  ...Object.entries(labels).map(([value, label]) => ({ value, label })),
]

/** Content purchases from the server: what was bought, whether it is paid and whether a book has been handed over. */
export function PurchasesDirectory() {
  const [filters, setFilters] = useState<PurchaseFilters>(emptyFilters)
  const [input, setInput] = useState("")
  const [openId, setOpenId] = useState<string | null>(null)
  const [selling, setSelling] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const t = window.setTimeout(() => {
      setFilters((f) => (f.search === input.trim() ? f : { ...f, search: input.trim(), page: 0 }))
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const reversedRange = rangeIsReversed(filters.from, filters.to)
  const query = usePurchaseList(filters, !reversedRange)
  const options = useSaleOptions()
  // Rows are shown only for an answer to the current question.
  const data = !reversedRange && !query.isPlaceholderData ? query.data : undefined
  const total = data?.total ?? 0
  const range = data ? shownRange(filters.page, data.purchases.length, total) : null
  const access = accessState(query.error) ?? accessState(options.error)

  // A page past the end (a row left the filter) falls back to the last one.
  useEffect(() => {
    if (data && filters.page > pageCount(data.total) - 1)
      setFilters((f) => ({ ...f, page: pageCount(data.total) - 1 }))
  }, [data, filters.page])

  const set = <K extends keyof PurchaseFilters>(key: K, value: PurchaseFilters[K]) =>
    setFilters((f) => ({ ...f, [key]: value, page: 0 }))

  const selects = [
    { key: "status", label: "Status", options: labelled(statusLabels, "All statuses") },
    { key: "handover", label: "Handover", options: labelled(handoverLabels, "Any handover") },
    { key: "channel", label: "Channel", options: labelled(channelLabels, "Online and physical") },
    {
      key: "branchId",
      label: "Branch",
      options: [
        { value: "all", label: "All branches" },
        ...(options.data?.branches.map((b) => ({ value: b.id, label: b.name })) ?? []),
      ],
    },
  ] as const

  const heading = (
    <div className="flex flex-col gap-1">
      <h1 className="text-2xl font-semibold tracking-tight">Purchases</h1>
      <p className="max-w-2xl text-sm text-muted-foreground">
        Items students have bought. A purchase turns paid when its invoice is paid; books are then handed over.
      </p>
    </div>
  )

  if (access === "forbidden") {
    return (
      <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        <div className="flex flex-col gap-6">
          {heading}
          <Card className="py-0">
            <div role="status" className="flex flex-col items-center gap-3 px-6 py-16 text-center">
              <ShieldAlertIcon className="size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-base font-medium">You do not have permission</p>
              <p className="max-w-md text-sm text-muted-foreground">
                Purchases need the “hand over content” permission.
              </p>
            </div>
          </Card>
        </div>
      </main>
    )
  }

  const cards = [
    { label: "Purchases", value: data?.summary.total },
    { label: "Paid", value: data?.summary.paid },
    { label: "Pending", value: data?.summary.pending },
    { label: "Waiting for handover", value: data?.summary.waiting },
  ]

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {heading}
          <Button onClick={() => setSelling(true)} disabled={!options.data?.storeOn}>
            <PlusIcon data-icon="inline-start" />
            Sell an item
          </Button>
        </div>

        {options.data && !options.data.storeOn ? (
          <p role="status" className="rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            The content store is switched off. Past purchases are shown, but nothing can be sold, cancelled or handed
            over until it is switched on.
          </p>
        ) : null}

        {notice ? (
          <div role="status" className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            <span>{notice}</span>
            <Button variant="ghost" size="icon-xs" onClick={() => setNotice(null)} aria-label="Dismiss notice">
              <XIcon />
            </Button>
          </div>
        ) : null}

        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {cards.map((c) => (
            <Card key={c.label} className="gap-1 px-4 py-4">
              <dt className="text-sm text-muted-foreground">{c.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{c.value ?? "—"}</dd>
            </Card>
          ))}
        </dl>

        <Card className="gap-0 py-0">
          <div className="flex flex-wrap items-end gap-3 border-b px-4 py-3 sm:px-6">
            <div className="flex min-w-48 flex-1 flex-col gap-1.5">
              <Label htmlFor="purchase-search">Search</Label>
              <Input
                id="purchase-search"
                type="search"
                value={input}
                maxLength={PURCHASE_SEARCH_MAX}
                placeholder="Student, student number or item"
                onChange={(e) => setInput(e.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="purchase-from">Bought from</Label>
              <Input id="purchase-from" type="date" value={filters.from} onChange={(e) => set("from", e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="purchase-to">to</Label>
              <Input id="purchase-to" type="date" value={filters.to} onChange={(e) => set("to", e.target.value)} />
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
              onClick={() => {
                void query.refetch()
                void options.refetch()
              }}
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
          {[query, options].map((q, i) =>
            q.isError ? (
              <div key={i} role="alert" className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6">
                <p>{q.error.message}</p>
                <Button variant="outline" size="sm" onClick={() => void q.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null
          )}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4 sm:pl-6">Student</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Bought</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead>Payment</TableHead>
                <TableHead>Handover</TableHead>
                <TableHead className="pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.purchases.map((p) => (
                <TableRow key={p.id}>
                  <TableCell className="pl-4 sm:pl-6">
                    <span className="block font-medium">{p.studentName}</span>
                    <span className="block text-xs text-muted-foreground">{p.studentNo}</span>
                  </TableCell>
                  <TableCell>
                    <span className="block">{p.contentTitle}</span>
                    <span className="block text-xs text-muted-foreground">{p.branchName}</span>
                  </TableCell>
                  <TableCell>{whenText(p.purchasedAt, data.timeZone)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(p.price)}</TableCell>
                  <TableCell>
                    <PurchaseStatusBadge status={p.status} />
                  </TableCell>
                  <TableCell>
                    <HandoverBadge state={handoverState(p)} />
                  </TableCell>
                  <TableCell className="pr-4 text-right sm:pr-6">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setOpenId(p.id)}
                      aria-label={`Open ${p.contentTitle} for ${p.studentName}`}
                    >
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
              {data && data.purchases.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="h-28 text-center text-muted-foreground">
                    {isFiltered(filters) ? "No purchases match the search and filters." : "No purchases yet."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm sm:px-6">
            <p className="text-muted-foreground">
              {range ? `Showing ${range.from}–${range.to} of ${range.total}` : data ? "No purchases to show" : ""}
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

      {options.data ? (
        <PurchaseSaleDialog
          open={selling}
          onOpenChange={setSelling}
          options={options.data}
          onSold={({ purchaseId, existing }) => {
            setNotice(
              existing
                ? "This student already has a purchase of that item waiting for payment."
                : "Purchase created. Take the payment on the Payments screen."
            )
            setOpenId(purchaseId)
          }}
        />
      ) : null}
      <PurchaseDetailSheet purchaseId={openId} onClose={() => setOpenId(null)} onDone={setNotice} />
    </main>
  )
}
