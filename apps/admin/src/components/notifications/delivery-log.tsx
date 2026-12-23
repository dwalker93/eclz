"use client"

import { useEffect, useState } from "react"
import type { ReactNode } from "react"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@workspace/ui/components/table"
import {
  BellRingIcon,
  CircleAlertIcon,
  CircleHelpIcon,
  Clock3Icon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  XIcon,
} from "lucide-react"

import {
  NotificationChannelBadge,
  NotificationStatusBadge,
} from "@/components/notifications/notification-badges"
import { NotificationDetailSheet } from "@/components/notifications/notification-detail-sheet"
import { RefreshFailedNotice } from "@/components/refresh-failed-notice"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import {
  ALL,
  channelOptions,
  DELIVERY_PAGE_SIZE,
  emptyFilters,
  eventLabel,
  eventOptions,
  hasFilters,
  statusOptions,
} from "@/hooks/notifications/notification-view"
import type { DeliveryRow } from "@/hooks/notifications/types"
import { useDeliveries } from "@/hooks/notifications/use-notifications"
import { formatInstant } from "@/hooks/payments/payment-view"
import { usePagination } from "@/hooks/use-pagination"
import { getInitials } from "@/lib/students-data"

export function DeliveryLog({ onNotify }: { onNotify: (message: string) => void }) {
  const [filters, setFilters] = useState(emptyFilters)
  /** 0-based. */
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<DeliveryRow | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)

  const [search, setSearch] = useState("")
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(filters.search), 300)
    return () => window.clearTimeout(timer)
  }, [filters.search])

  const query = useDeliveries({ ...filters, search, page })
  const settled = query.data !== undefined && !query.isPlaceholderData && search === filters.search
  const rows = settled ? query.data!.notifications : null
  const total = settled ? query.data!.total : 0
  const summary = query.data?.summary
  const timeZone = query.data?.timezone ?? null
  const loadError = query.error?.message ?? null
  const busy = query.isFetching && !query.isError

  useEffect(() => {
    if (settled && page > clampPage(page, total, DELIVERY_PAGE_SIZE)) setPage(clampPage(page, total, DELIVERY_PAGE_SIZE))
  }, [settled, page, total])

  const totalPages = pageCount(total, DELIVERY_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1
  const range = rows ? shownRange(currentPage - 1, rows.length, total, DELIVERY_PAGE_SIZE) : null
  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const hasActiveFilters = hasFilters(filters)

  function change(patch: Partial<typeof emptyFilters>) {
    setFilters((current) => ({ ...current, ...patch }))
    setPage(0)
  }

  function clearFilters() {
    setFilters(emptyFilters)
    setPage(0)
  }

  function openRow(row: DeliveryRow) {
    setSelected(row)
    setSheetOpen(true)
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard icon={<BellRingIcon aria-hidden="true" />} value={summary?.total} label="Notifications" hint="Across all channels" />
        <SummaryCard icon={<Clock3Icon aria-hidden="true" />} value={summary?.waiting} label="Waiting" hint="Queued or being sent" />
        <SummaryCard icon={<CircleAlertIcon aria-hidden="true" />} value={summary?.failed} label="Failed" hint="Can be sent again" />
        <SummaryCard icon={<CircleHelpIcon aria-hidden="true" />} value={summary?.unconfirmed} label="Outcome unknown" hint="Check with the provider" />
      </div>

      <Card className="gap-0 py-0">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
          <div className="flex flex-col gap-0.5">
            <CardTitle className="flex items-center gap-2">
              <SendIcon className="size-4 text-muted-foreground" aria-hidden="true" />
              Delivery log
            </CardTitle>
            <CardDescription>
              {rows ? `${total} ${total === 1 ? "notification matches" : "notifications match"}.` : "Newest first."}
            </CardDescription>
          </div>
          <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
            <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
            {busy ? "Refreshing" : "Refresh"}
          </Button>
        </CardHeader>

        {loadError && query.data ? (
          <RefreshFailedNotice what="notifications" message={loadError} retrying={query.isFetching} onRetry={() => void query.refetch()} />
        ) : null}

        <div className="grid grid-cols-1 gap-2 border-b px-4 py-3 sm:grid-cols-2 sm:px-6 lg:grid-cols-[minmax(0,1fr)_10rem_11rem_12rem_auto]">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              type="search"
              value={filters.search}
              maxLength={200}
              onChange={(event) => change({ search: event.target.value })}
              placeholder="Name, phone, email, key or content"
              aria-label="Search notifications"
              className="pl-8"
            />
          </div>

          {(
            [
              ["channel", channelOptions, "Filter by channel"],
              ["status", statusOptions, "Filter by status"],
              ["event", eventOptions, "Filter by event"],
            ] as const
          ).map(([key, options, label]) => (
            <Select key={key} items={options} value={filters[key]} onValueChange={(value) => change({ [key]: value ?? ALL })}>
              <SelectTrigger className="w-full" aria-label={label}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ))}

          <Button variant="outline" onClick={clearFilters} disabled={!hasActiveFilters}>
            <XIcon data-icon="inline-start" />
            Clear
          </Button>
        </div>

        {rows === null ? (
          loadError && !query.data ? (
            <div role="alert" className="flex flex-col items-center gap-3 px-6 py-14 text-center">
              <p className="text-sm">{loadError}</p>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()} disabled={query.isFetching}>
                Try again
              </Button>
            </div>
          ) : loadError ? null : (
            <p className="px-6 py-14 text-center text-sm text-muted-foreground">Loading…</p>
          )
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-14 text-center">
            <p className="text-sm font-medium">{hasActiveFilters ? "No notifications match" : "No notifications yet"}</p>
            {hasActiveFilters ? (
              <Button variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">Recipient</TableHead>
                <TableHead className="text-muted-foreground">Event</TableHead>
                <TableHead className="text-muted-foreground">Channel</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="hidden text-muted-foreground md:table-cell">Created</TableHead>
                <TableHead className="hidden pr-4 text-muted-foreground sm:pr-6 lg:table-cell">Failure</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id} className="align-top">
                  <TableCell className="py-3 pl-4 sm:pl-6">
                    <button
                      type="button"
                      onClick={() => openRow(row)}
                      className="flex items-start gap-2.5 text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      aria-label={`Open ${eventLabel(row.event)} for ${row.recipient}`}
                    >
                      <Avatar className="mt-0.5 size-8">
                        <AvatarFallback className="text-[11px]">{getInitials(row.recipient || "?")}</AvatarFallback>
                      </Avatar>
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="max-w-[14rem] truncate text-sm font-medium">{row.recipient || "Unknown recipient"}</span>
                        <span className="max-w-[14rem] truncate text-xs text-muted-foreground">{row.address ?? row.message.subject}</span>
                      </span>
                    </button>
                  </TableCell>
                  <TableCell className="py-3 text-sm">{eventLabel(row.event)}</TableCell>
                  <TableCell className="py-3">
                    <NotificationChannelBadge channel={row.channel} />
                  </TableCell>
                  <TableCell className="py-3">
                    <NotificationStatusBadge status={row.status} />
                  </TableCell>
                  <TableCell className="hidden py-3 whitespace-nowrap text-muted-foreground md:table-cell">
                    {formatInstant(row.createdAt, timeZone)}
                  </TableCell>
                  <TableCell className="hidden max-w-[14rem] py-3 pr-4 sm:pr-6 lg:table-cell">
                    {row.error ? (
                      <span className="block truncate text-xs text-destructive" title={row.error}>
                        {row.error}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        <div className="flex flex-col-reverse items-center justify-between gap-3 border-t px-4 py-3 sm:flex-row sm:px-6">
          <p className="text-xs text-muted-foreground" aria-live="polite">
            {range && total > 0 ? (
              <>
                Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{total}</span>
              </>
            ) : (
              ""
            )}
          </p>

          <Pagination className="mx-0 w-auto justify-start sm:justify-end">
            <PaginationContent>
              <PaginationItem>
                <Button variant="ghost" size="sm" onClick={() => setPage(currentPage - 2)} disabled={currentPage === 1} aria-label="Go to previous page">
                  Previous
                </Button>
              </PaginationItem>
              {showLeftEllipsis ? (
                <PaginationItem>
                  <PaginationEllipsis />
                </PaginationItem>
              ) : null}
              {pages.map((pageNumber) => (
                <PaginationItem key={pageNumber}>
                  <Button
                    variant={pageNumber === currentPage ? "outline" : "ghost"}
                    size="icon-sm"
                    onClick={() => setPage(pageNumber - 1)}
                    aria-current={pageNumber === currentPage ? "page" : undefined}
                    aria-label={`Go to page ${pageNumber}`}
                    className="tabular-nums"
                  >
                    {pageNumber}
                  </Button>
                </PaginationItem>
              ))}
              {showRightEllipsis ? (
                <PaginationItem>
                  <PaginationEllipsis />
                </PaginationItem>
              ) : null}
              <PaginationItem>
                <Button variant="ghost" size="sm" onClick={() => setPage(currentPage)} disabled={currentPage === totalPages} aria-label="Go to next page">
                  Next
                </Button>
              </PaginationItem>
            </PaginationContent>
          </Pagination>
        </div>
      </Card>

      <NotificationDetailSheet row={selected} timeZone={timeZone} open={sheetOpen} onOpenChange={setSheetOpen} onDone={onNotify} />
    </div>
  )
}

function SummaryCard({
  icon,
  value,
  label,
  hint,
}: {
  icon: ReactNode
  value: number | undefined
  label: string
  hint: string
}) {
  return (
    <Card size="sm" className="gap-1.5">
      <CardHeader className="flex flex-row items-center gap-2">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary [&>svg]:size-4">
          {icon}
        </div>
        <span className="truncate text-2xl font-semibold tabular-nums">
          {value ?? "—"}
        </span>
      </CardHeader>
      <div className="flex flex-col gap-0.5 px-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  )
}
