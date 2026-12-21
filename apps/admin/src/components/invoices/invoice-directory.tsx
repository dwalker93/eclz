"use client"

import { useEffect, useRef, useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
} from "@workspace/ui/components/pagination"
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
import {
  BadgeCheckIcon,
  BanIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleDollarSignIcon,
  ClockIcon,
  FileTextIcon,
  InfoIcon,
  LayersIcon,
  PercentIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import {
  AdjustInvoiceDialog,
  CancelInvoiceDialog,
} from "@/components/invoices/invoice-action-dialogs"
import { InvoiceDetailSheet } from "@/components/invoices/invoice-detail-sheet"
import { InvoiceStatusBadge } from "@/components/invoices/invoice-status-badge"
import { useBranches } from "@/hooks/branches/use-branches"
import {
  ALL,
  clampPage,
  dateRangeError,
  hasActiveFilters,
  invoiceTabs,
  nextTab,
  pageCount,
  shownRange,
  statusLabels,
  tabCount,
  countsKey,
  visibleCounts,
  tabLabel,
} from "@/hooks/invoices/invoice-view"
import type { InvoiceCounts, InvoiceItem, InvoiceRow, InvoiceTab } from "@/hooks/invoices/types"
import { useInvoices } from "@/hooks/invoices/use-invoices"
import { branchFilterOptions, formatMoney } from "@/hooks/payments/payment-view"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const tabIcons: Record<InvoiceTab, ReactNode> = {
  all: <LayersIcon aria-hidden="true" />,
  pending: <ClockIcon aria-hidden="true" />,
  partial: <CircleDollarSignIcon aria-hidden="true" />,
  overdue: <TriangleAlertIcon aria-hidden="true" />,
  paid: <BadgeCheckIcon aria-hidden="true" />,
  waived: <PercentIcon aria-hidden="true" />,
  cancelled: <BanIcon aria-hidden="true" />,
}

type Action =
  | { kind: "adjust"; invoice: InvoiceRow; items: InvoiceItem[] }
  | { kind: "cancel"; invoice: InvoiceRow }

/**
 * Invoices: a tab for each standing with its count, a search, filters for branch and the days an invoice was issued and falls due, a paged table, the
 * detail sheet and the two corrections an issued invoice allows (an adjustment or discount, and cancelling), all from the server. A caller sees the
 * invoices of the branches they may read.
 */
export function InvoiceDirectory() {
  const [activeTab, setActiveTab] = useState<InvoiceTab>("all")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [branchId, setBranchId] = useState(ALL)
  const [issuedFrom, setIssuedFrom] = useState("")
  const [issuedTo, setIssuedTo] = useState("")
  const [dueFrom, setDueFrom] = useState("")
  const [dueTo, setDueTo] = useState("")
  const [page, setPage] = useState(0)
  // The open invoice is a copy of the row it was opened from, so a refresh that moves or drops the row does not close the sheet under the reader.
  const [selected, setSelected] = useState<InvoiceRow | null>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const issuedError = dateRangeError(issuedFrom, issuedTo, "issue")
  const dueError = dateRangeError(dueFrom, dueTo, "due")
  const query = useInvoices({
    page,
    tab: activeTab,
    search,
    branchId,
    // A range that ends before it starts is not sent; the message below says why nothing changed.
    issuedFrom: issuedError ? "" : issuedFrom,
    issuedTo: issuedError ? "" : issuedTo,
    dueFrom: dueError ? "" : dueFrom,
    dueTo: dueError ? "" : dueTo,
  })
  const branches = useBranches()

  // Rows of another tab or page are never shown while the right ones load.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.invoices : null
  const total = settled ? query.data!.total : 0
  // Tab counts belong to the search, branch and dates; they stay while a page or tab loads but never show another filter set's numbers.
  const countsFor = countsKey({
    search,
    branchId,
    issuedFrom: issuedError ? "" : issuedFrom,
    issuedTo: issuedError ? "" : issuedTo,
    dueFrom: dueError ? "" : dueFrom,
    dueTo: dueError ? "" : dueTo,
  })
  const lastCounts = useRef<{ key: string; counts: InvoiceCounts } | null>(null)
  if (settled) lastCounts.current = { key: countsFor, counts: query.data!.counts }
  const counts = visibleCounts(settled ? query.data!.counts : undefined, lastCounts.current, countsFor)
  const totalPages = pageCount(total)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list, or invoices moved on) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total))
      setPage(clampPage(page, total))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const filters = { search, branchId, issuedFrom, issuedTo, dueFrom, dueTo }
  const anyFilter = hasActiveFilters(filters)
  const listError = query.error
    ? query.error instanceof ApiError
      ? query.error.message
      : "Could not load the invoices."
    : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total) : null
  const branchOptions = branchFilterOptions(branches.data)

  function changeTab(tab: InvoiceTab) {
    setActiveTab(tab)
    setPage(0)
  }

  function changeDay(set: (v: string) => void) {
    return (value: string) => {
      set(value)
      setPage(0)
    }
  }

  function clearFilters() {
    setInput("")
    setSearch("")
    setBranchId(ALL)
    setIssuedFrom("")
    setIssuedTo("")
    setDueFrom("")
    setDueTo("")
    setPage(0)
  }

  function act(next: Action) {
    setSelected(null)
    setAction(next)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextTab(activeTab, event.key)
    if (!next) return
    event.preventDefault()
    changeTab(next)
    document.getElementById(`inv-tab-${next}`)?.focus()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Invoices</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            What each student has been billed and what is still owed. An issued
            invoice is never edited: it is corrected with an adjustment or a
            discount, or cancelled.
          </p>
        </div>

        {notice ? (
          <div
            role="status"
            className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm"
          >
            <div className="flex items-start gap-2">
              <InfoIcon
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span>{notice}</span>
            </div>
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setNotice(null)}
              aria-label="Dismiss notice"
            >
              <XIcon />
            </Button>
          </div>
        ) : null}

        <div
          role="tablist"
          aria-label="Invoice status"
          onKeyDown={handleTabKeyDown}
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {invoiceTabs.map((tab) => (
            <TabButton
              key={tab}
              id={`inv-tab-${tab}`}
              controls="inv-panel"
              isActive={activeTab === tab}
              icon={tabIcons[tab]}
              label={tabLabel(tab)}
              count={tabCount(counts, tab)}
              onClick={() => changeTab(tab)}
            />
          ))}
        </div>

        <Card
          id="inv-panel"
          role="tabpanel"
          aria-labelledby={`inv-tab-${activeTab}`}
          tabIndex={0}
          className="gap-0 py-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>
                {activeTab === "all" ? "All invoices" : `${statusLabels[activeTab]} invoices`}
              </CardTitle>
              <CardDescription>
                {settled
                  ? `${total} ${total === 1 ? "invoice matches" : "invoices match"} the current filters.`
                  : listError
                    ? "The invoices could not be loaded."
                    : "Loading invoices…"}
              </CardDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void query.refetch()}
              disabled={busy}
            >
              <RefreshCwIcon
                data-icon="inline-start"
                className={busy ? "animate-spin" : undefined}
              />
              {busy ? "Refreshing" : "Refresh"}
            </Button>
          </CardHeader>

          <div className="border-b px-4 py-3 sm:px-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="Search by student name or number"
                  aria-label="Search invoices"
                  maxLength={100}
                  className="pl-8"
                />
              </div>

              <Select
                items={branchOptions}
                value={branchId}
                onValueChange={(value) => {
                  setBranchId(value ?? ALL)
                  setPage(0)
                }}
              >
                <SelectTrigger className="w-full" aria-label="Filter by branch">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {branchOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <DayRange
                label="Issued"
                from={issuedFrom}
                to={issuedTo}
                invalid={issuedError !== null}
                onFrom={changeDay(setIssuedFrom)}
                onTo={changeDay(setIssuedTo)}
              />
              <DayRange
                label="Due"
                from={dueFrom}
                to={dueTo}
                invalid={dueError !== null}
                onFrom={changeDay(setDueFrom)}
                onTo={changeDay(setDueTo)}
              />
            </div>
            <div className="mt-2 flex justify-end">
              <Button
                variant="outline"
                size="sm"
                onClick={clearFilters}
                disabled={!anyFilter && input.length === 0}
              >
                Reset
              </Button>
            </div>
            {issuedError || dueError ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {[issuedError, dueError].filter(Boolean).join(" ")} The days are
                not applied until they are in order.
              </p>
            ) : null}
            {branches.isError ? (
              <div
                role="alert"
                className="mt-2 flex items-center gap-3 text-xs text-destructive"
              >
                <p>Could not load the branches for the filter.</p>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => void branches.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : null}
          </div>

          {listError ? (
            <div
              role="alert"
              className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6"
            >
              <p>{listError}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void query.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">
                  Student
                </TableHead>
                <TableHead className="text-muted-foreground">Issued</TableHead>
                <TableHead className="text-muted-foreground">Due</TableHead>
                <TableHead className="text-right text-muted-foreground">Total</TableHead>
                <TableHead className="text-right text-muted-foreground">Balance</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="w-20 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={busy}>
              {!settled && !listError ? (
                <InvoiceTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((invoice) => (
                  <TableRow key={invoice.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button
                        type="button"
                        onClick={() => setSelected(invoice)}
                        className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="font-medium text-card-foreground hover:underline">
                          {invoice.studentName}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {invoice.studentNo} · {invoice.branchName}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDisplayDate(invoice.issuedOn)}
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatDisplayDate(invoice.dueDate)}
                    </TableCell>
                    <TableCell className="text-right">
                      <span className="text-sm font-medium tabular-nums">
                        {formatMoney(invoice.total)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <span className="text-sm tabular-nums">
                        {formatMoney(invoice.balance)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <InvoiceStatusBadge status={invoice.status} />
                    </TableCell>
                    <TableCell className="pr-4 text-right sm:pr-6">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelected(invoice)}
                        aria-label={`View invoice of ${invoice.studentName}, ${formatMoney(invoice.total)}`}
                      >
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={7} className="h-64 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        {listError ? (
                          <TriangleAlertIcon className="size-5" aria-hidden="true" />
                        ) : (
                          <FileTextIcon className="size-5" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">
                          {listError
                            ? "The invoices could not be loaded"
                            : activeTab === "all"
                              ? "No invoices"
                              : `No ${statusLabels[activeTab].toLowerCase()} invoices`}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {listError
                            ? "Use Try again above once the problem is fixed."
                            : anyFilter
                              ? "Try a different search, branch or range of days."
                              : "Nothing here."}
                        </p>
                      </div>
                      {anyFilter && !listError ? (
                        <Button variant="outline" size="sm" onClick={clearFilters}>
                          Clear filters
                        </Button>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {listError ? (
                "The invoices could not be loaded"
              ) : range ? (
                <>
                  Showing{" "}
                  <span className="tabular-nums">
                    {range.from}–{range.to}
                  </span>{" "}
                  of <span className="tabular-nums">{range.total}</span>{" "}
                  invoices
                </>
              ) : (
                "No invoices to show"
              )}
            </p>

            <Pagination className="mx-0 w-auto justify-start sm:justify-end">
              <PaginationContent>
                <PaginationItem>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPage(Math.max(0, currentPage - 2))}
                    disabled={currentPage === 1 || busy}
                    aria-label="Go to previous page"
                  >
                    <ChevronLeftIcon aria-hidden="true" />
                    Previous
                  </Button>
                </PaginationItem>

                {showLeftEllipsis ? (
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : null}

                {pages.map((pageNumber) => {
                  const isActive = pageNumber === currentPage
                  return (
                    <PaginationItem key={pageNumber}>
                      <Button
                        variant={isActive ? "outline" : "ghost"}
                        size="icon-sm"
                        onClick={() => setPage(pageNumber - 1)}
                        disabled={busy}
                        aria-current={isActive ? "page" : undefined}
                        aria-label={`Go to page ${pageNumber}`}
                        className="tabular-nums"
                      >
                        {pageNumber}
                      </Button>
                    </PaginationItem>
                  )
                })}

                {showRightEllipsis ? (
                  <PaginationItem>
                    <PaginationEllipsis />
                  </PaginationItem>
                ) : null}

                <PaginationItem>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPage(currentPage)}
                    disabled={currentPage === totalPages || busy}
                    aria-label="Go to next page"
                  >
                    Next
                    <ChevronRightIcon aria-hidden="true" />
                  </Button>
                </PaginationItem>
              </PaginationContent>
            </Pagination>
          </div>
        </Card>

        <div className="flex items-start gap-2 rounded-lg border border-dashed px-4 py-3 text-xs text-muted-foreground">
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            An adjustment or discount changes the total; it never goes below
            what has been paid. Cancelling an invoice lets the billing job bill
            that period again, and is not offered while a payment counts toward
            the invoice. You see the invoices of the branches you may read.
          </span>
        </div>
      </div>

      <InvoiceDetailSheet
        invoice={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onAdjust={(invoice, items) => act({ kind: "adjust", invoice, items })}
        onCancel={(invoice) => act({ kind: "cancel", invoice })}
      />

      <AdjustInvoiceDialog
        invoice={action?.kind === "adjust" ? action.invoice : null}
        items={action?.kind === "adjust" ? action.items : []}
        open={action?.kind === "adjust"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
        onDone={setNotice}
      />
      <CancelInvoiceDialog
        invoice={action?.kind === "cancel" ? action.invoice : null}
        open={action?.kind === "cancel"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
        onDone={setNotice}
      />
    </main>
  )
}

function DayRange({
  label,
  from,
  to,
  invalid,
  onFrom,
  onTo,
}: {
  label: string
  from: string
  to: string
  invalid: boolean
  onFrom: (value: string) => void
  onTo: (value: string) => void
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
      <span className="w-14">{label}</span>
      <Input
        type="date"
        value={from}
        onChange={(e) => onFrom(e.target.value)}
        aria-label={`${label} from`}
        aria-invalid={invalid ? true : undefined}
        className="w-auto"
      />
      <span>to</span>
      <Input
        type="date"
        value={to}
        onChange={(e) => onTo(e.target.value)}
        aria-label={`${label} to`}
        aria-invalid={invalid ? true : undefined}
        className="w-auto"
      />
    </div>
  )
}

function TabButton({
  id,
  controls,
  isActive,
  icon,
  label,
  count,
  onClick,
}: {
  id: string
  controls: string
  isActive: boolean
  icon: ReactNode
  label: string
  count: number | null
  onClick: () => void
}) {
  return (
    <button
      id={id}
      type="button"
      role="tab"
      aria-selected={isActive}
      aria-controls={controls}
      tabIndex={isActive ? 0 : -1}
      onClick={onClick}
      className={
        isActive
          ? "inline-flex items-center gap-1.5 rounded-md bg-background px-3 py-1.5 text-sm font-medium text-foreground shadow-sm transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-4"
          : "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none [&>svg]:size-4"
      }
    >
      {icon}
      {label}
      <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">
        {count ?? "–"}
      </span>
    </button>
  )
}

function InvoiceTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-24" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="ml-auto h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="ml-auto h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-5 w-20 rounded-full" />
          </TableCell>
          <TableCell className="pr-4 sm:pr-6">
            <Skeleton className="ml-auto h-7 w-12 rounded-md" />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}
