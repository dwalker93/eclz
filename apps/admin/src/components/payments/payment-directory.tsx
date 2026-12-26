"use client"

import { useEffect, useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button, buttonVariants } from "@workspace/ui/components/button"
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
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
  BanknoteIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  EllipsisVerticalIcon,
  InfoIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
  WalletIcon,
  PrinterIcon,
  XIcon,
} from "lucide-react"

import {
  CashPaymentDialog,
  ReasonDialog,
  VerifyPaymentDialog,
} from "@/components/payments/payment-action-dialogs"
import { PaymentDetailSheet } from "@/components/payments/payment-detail-sheet"
import { PaymentMethodLabel } from "@/components/payments/payment-method-label"
import { PaymentStatusBadge } from "@/components/payments/payment-status-badge"
import { printHref } from "@/hooks/receipts/receipt-view"
import { useOrganization } from "@/hooks/organization/use-organization"
import {
  ALL,
  bankText,
  branchFilterOptions,
  clampPage,
  dateRangeError,
  formatInstant,
  formatMoney,
  hasActiveFilters,
  methodFilterOptions,
  nextTab,
  pageCount,
  paymentTabs,
  shownRange,
  statusLabels,
  tabCount,
  tabLabel,
} from "@/hooks/payments/payment-view"
import type { PaymentRow, PaymentTab } from "@/hooks/payments/types"
import { usePaymentOptions, usePayments } from "@/hooks/payments/use-payments"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"

const tabIcons: Record<PaymentTab, ReactNode> = {
  pending_verification: <ClockIcon aria-hidden="true" />,
  verified: <BadgeCheckIcon aria-hidden="true" />,
  rejected: <XIcon aria-hidden="true" />,
  voided: <BanIcon aria-hidden="true" />,
}

type Action =
  | { kind: "verify"; payment: PaymentRow }
  | { kind: "reject"; payment: PaymentRow }
  | { kind: "void"; payment: PaymentRow }

/**
 * Payments: a tab for each standing with its count, a search, filters for branch, method and the days a payment was submitted, a paged table, the detail
 * sheet and the verify, reject, void and cash-entry dialogs, all from the server. What a caller sees is limited to the branches they may verify in.
 */
export function PaymentDirectory() {
  const [activeTab, setActiveTab] = useState<PaymentTab>("pending_verification")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [branchId, setBranchId] = useState(ALL)
  const [methodId, setMethodId] = useState(ALL)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [cashOpen, setCashOpen] = useState(false)
  const [notice, setNotice] = useState<{ message: string; receiptPaymentId?: string } | null>(null)
  const done = (message: string, receiptPaymentId?: string) => setNotice({ message, receiptPaymentId })

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const rangeError = dateRangeError(from, to)
  const query = usePayments({
    page,
    tab: activeTab,
    search,
    branchId,
    methodId,
    // A range that ends before it starts is not sent; the message below says why nothing changed.
    from: rangeError ? "" : from,
    to: rangeError ? "" : to,
  })
  const options = usePaymentOptions("verify")
  const timeZone = useOrganization().data?.timezone ?? null

  // Rows of another tab or page are never shown while the right ones load, so no action can be taken on a row that is not the one asked for.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.payments : null
  const total = settled ? query.data!.total : 0
  const counts = query.data?.counts
  const totalPages = pageCount(total)
  const currentPage = Math.min(page, totalPages - 1) + 1
  const selected = rows?.find((r) => r.id === selectedId) ?? null

  // The open payment stays open while it is in the rows. When a settled answer no longer has it (a filter, another tab, or the payment moved on), it is
  // closed here; the sheet's own close handler is not enough, because closing by a prop does not call it.
  useEffect(() => {
    if (rows !== null && selectedId !== null && !rows.some((r) => r.id === selectedId)) setSelectedId(null)
  }, [rows, selectedId])

  // A page past the end (a filter narrowed the list, or payments moved on) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total))
      setPage(clampPage(page, total))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const anyFilter = hasActiveFilters({ search, branchId, methodId, from, to })
  const listError = query.error
    ? query.error instanceof ApiError
      ? query.error.message
      : "Could not load the payments."
    : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total) : null
  const branchOptions = branchFilterOptions(options.data?.branches)
  const methodOptions = methodFilterOptions(options.data?.methods)

  function changeTab(tab: PaymentTab) {
    setActiveTab(tab)
    setPage(0)
  }

  function changeFilter(set: (v: string) => void) {
    return (value: string | null) => {
      set(value ?? ALL)
      setPage(0)
    }
  }

  function clearFilters() {
    setInput("")
    setSearch("")
    setBranchId(ALL)
    setMethodId(ALL)
    setFrom("")
    setTo("")
    setPage(0)
  }

  function act(next: Action) {
    setSelectedId(null)
    setAction(next)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextTab(activeTab, event.key)
    if (!next) return
    event.preventDefault()
    changeTab(next)
    document.getElementById(`pay-tab-${next}`)?.focus()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Payments</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Bank transfers wait here until they are checked against the slip
              and allocated to what the student owes. Verifying issues the
              receipt; a verified payment can later be voided.
            </p>
          </div>
          <Button onClick={() => setCashOpen(true)}>
            <BanknoteIcon data-icon="inline-start" />
            Record cash
          </Button>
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
              <span>
                {notice.message}
                {notice.receiptPaymentId ? (
                  <a
                    href={printHref({ paymentId: notice.receiptPaymentId })}
                    target="_blank"
                    rel="noopener"
                    className={buttonVariants({ variant: "outline", size: "sm", className: "ml-3" })}
                  >
                    <PrinterIcon data-icon="inline-start" />
                    Print receipt
                  </a>
                ) : null}
              </span>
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
          aria-label="Payment status"
          onKeyDown={handleTabKeyDown}
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {paymentTabs.map((tab) => (
            <TabButton
              key={tab}
              id={`pay-tab-${tab}`}
              controls="pay-panel"
              isActive={activeTab === tab}
              icon={tabIcons[tab]}
              label={tabLabel(tab)}
              count={tabCount(counts, tab)}
              onClick={() => changeTab(tab)}
            />
          ))}
        </div>

        <Card
          id="pay-panel"
          role="tabpanel"
          aria-labelledby={`pay-tab-${activeTab}`}
          tabIndex={0}
          className="gap-0 py-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>{statusLabels[activeTab]} payments</CardTitle>
              <CardDescription>
                {settled
                  ? `${total} ${total === 1 ? "payment matches" : "payments match"} the current filters.`
                  : listError
                    ? "The payments could not be loaded."
                    : "Loading payments…"}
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
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="Search by student, number, reference or receipt"
                  aria-label="Search payments"
                  maxLength={100}
                  className="pl-8"
                />
              </div>

              <Select
                items={branchOptions}
                value={branchId}
                onValueChange={changeFilter(setBranchId)}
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

              <Select
                items={methodOptions}
                value={methodId}
                onValueChange={changeFilter(setMethodId)}
              >
                <SelectTrigger className="w-full" aria-label="Filter by method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {methodOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="flex items-center gap-2 sm:col-span-2 lg:col-span-3">
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  Submitted from
                  <Input
                    type="date"
                    value={from}
                    onChange={(e) => {
                      setFrom(e.target.value)
                      setPage(0)
                    }}
                    aria-label="Submitted from"
                    aria-invalid={rangeError ? true : undefined}
                    className="w-auto"
                  />
                </label>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  to
                  <Input
                    type="date"
                    value={to}
                    onChange={(e) => {
                      setTo(e.target.value)
                      setPage(0)
                    }}
                    aria-label="Submitted to"
                    aria-invalid={rangeError ? true : undefined}
                    className="w-auto"
                  />
                </label>
                <Button
                  variant="outline"
                  onClick={clearFilters}
                  disabled={!anyFilter && input.length === 0}
                >
                  Reset
                </Button>
              </div>
            </div>
            {rangeError ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {rangeError} The days are not applied until they are in order.
              </p>
            ) : null}
            {options.isError ? (
              <div
                role="alert"
                className="mt-2 flex items-center gap-3 text-xs text-destructive"
              >
                <p>Could not load the branches and methods for the filters.</p>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => void options.refetch()}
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
                <TableHead className="text-muted-foreground">Amount</TableHead>
                <TableHead className="text-muted-foreground">Method</TableHead>
                <TableHead className="text-muted-foreground">Reference</TableHead>
                <TableHead className="text-muted-foreground">Submitted</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="w-12 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={busy}>
              {!settled && !listError ? (
                <PaymentTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((payment) => (
                  <TableRow key={payment.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button
                        type="button"
                        onClick={() => setSelectedId(payment.id)}
                        className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="font-medium text-card-foreground hover:underline">
                          {payment.studentName}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {payment.studentNo} · {payment.branchName}
                        </span>
                      </button>
                    </TableCell>
                    <TableCell>
                      <span className="text-sm font-medium tabular-nums">
                        {formatMoney(payment.amount)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1">
                        <PaymentMethodLabel
                          method={payment.methodType}
                          className="w-fit"
                        />
                        <span className="text-xs text-muted-foreground">
                          {bankText(payment)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      <div className="flex flex-col">
                        <span>{payment.referenceNo ?? "—"}</span>
                        {payment.receiptNo ? (
                          <span className="text-xs">
                            Receipt {payment.receiptNo}
                          </span>
                        ) : null}
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {formatInstant(payment.submittedAt, timeZone)}
                    </TableCell>
                    <TableCell>
                      <PaymentStatusBadge status={payment.status} />
                    </TableCell>
                    <TableCell className="pr-4 text-right sm:pr-6">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Actions for ${payment.studentName}, ${formatMoney(payment.amount)}`}
                            />
                          }
                        >
                          <EllipsisVerticalIcon
                            className="size-4"
                            aria-hidden="true"
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuGroup>
                            <DropdownMenuLabel className="truncate">
                              {payment.studentName}
                            </DropdownMenuLabel>
                            <DropdownMenuItem
                              onClick={() => setSelectedId(payment.id)}
                            >
                              <InfoIcon aria-hidden="true" />
                              View details
                            </DropdownMenuItem>
                            {payment.status === "pending_verification" ? (
                              <>
                                <DropdownMenuItem
                                  onClick={() => act({ kind: "verify", payment })}
                                >
                                  <BadgeCheckIcon aria-hidden="true" />
                                  Verify
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => act({ kind: "reject", payment })}
                                >
                                  <XIcon aria-hidden="true" />
                                  Reject
                                </DropdownMenuItem>
                              </>
                            ) : null}
                            {payment.status === "verified" ? (
                              <DropdownMenuItem
                                onClick={() => act({ kind: "void", payment })}
                              >
                                <BanIcon aria-hidden="true" />
                                Void
                              </DropdownMenuItem>
                            ) : null}
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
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
                          <WalletIcon className="size-5" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">
                          {listError
                            ? "The payments could not be loaded"
                            : `No ${statusLabels[activeTab].toLowerCase()} payments`}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {listError
                            ? "Use Try again above once the problem is fixed."
                            : anyFilter
                              ? "Try a different search, branch, method or range of days."
                              : activeTab === "pending_verification"
                                ? "Nothing is waiting to be verified."
                                : "Nothing here."}
                        </p>
                      </div>
                      {anyFilter && !listError ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={clearFilters}
                        >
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
              {range ? (
                <>
                  Showing{" "}
                  <span className="tabular-nums">
                    {range.from}–{range.to}
                  </span>{" "}
                  of <span className="tabular-nums">{range.total}</span>{" "}
                  payments
                </>
              ) : (
                "No payments to show"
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
            Verifying allocates the whole payment to what the student owes and
            cannot be undone except by voiding, which reverses the allocations,
            the receipt and any commission accrued from them. A payment is
            never edited or deleted. You see the payments of the branches you
            may verify in.
          </span>
        </div>
      </div>

      <PaymentDetailSheet
        payment={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null)
        }}
        onVerify={(payment) => act({ kind: "verify", payment })}
        onReject={(payment) => act({ kind: "reject", payment })}
        onVoid={(payment) => act({ kind: "void", payment })}
      />

      <VerifyPaymentDialog
        payment={action?.kind === "verify" ? action.payment : null}
        open={action?.kind === "verify"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
        onDone={done}
      />
      <ReasonDialog
        kind={action?.kind === "void" ? "void" : "reject"}
        payment={
          action?.kind === "reject" || action?.kind === "void"
            ? action.payment
            : null
        }
        open={action?.kind === "reject" || action?.kind === "void"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
        onDone={done}
      />
      <CashPaymentDialog
        open={cashOpen}
        onOpenChange={setCashOpen}
        onDone={done}
      />
    </main>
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

function PaymentTableSkeleton() {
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
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-3 w-20" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-28" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-5 w-20 rounded-full" />
          </TableCell>
          <TableCell className="pr-4 sm:pr-6">
            <Skeleton className="ml-auto size-7 rounded-md" />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}
