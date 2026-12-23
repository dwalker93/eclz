"use client"

import { useEffect, useState } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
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
  CalendarIcon,
  CpuIcon,
  EyeIcon,
  FingerprintIcon,
  InfoIcon,
  LayersIcon,
  RefreshCwIcon,
  ScrollTextIcon,
  SearchIcon,
  TriangleAlertIcon,
  UserRoundIcon,
  UsersIcon,
  XIcon,
} from "lucide-react"

import { AuditDetailSheet } from "@/components/audit-log/audit-detail-sheet"
import {
  ALL,
  AUDIT_PAGE_SIZE,
  actionOptions,
  actorOptions,
  emptyFilters,
  entityTypeLabel,
  entityTypeOptions,
  entryTime,
  hasFilters,
  presetRange,
  rangeOptions,
  shortId,
  summaryOf,
} from "@/hooks/audit-log/audit-view"
import type { AuditEntry } from "@/hooks/audit-log/types"
import {
  useAuditEntries,
  useAuditFacets,
} from "@/hooks/audit-log/use-audit-log"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"

export function AuditLogDirectory() {
  const [filters, setFilters] = useState(emptyFilters)
  const [rangePreset, setRangePreset] = useState(ALL)
  /** 0-based. */
  const [page, setPage] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [detailRecord, setDetailRecord] = useState<AuditEntry | null>(null)

  // The search asks the server once typing pauses.
  const [search, setSearch] = useState("")
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(filters.search), 300)
    return () => window.clearTimeout(timer)
  }, [filters.search])

  const facetsQuery = useAuditFacets()
  const facets = facetsQuery.data
  const timeZone = facets?.timezone ?? null
  const query = useAuditEntries({ ...filters, search, page })
  const settled =
    query.data !== undefined &&
    !query.isPlaceholderData &&
    search === filters.search
  const rows = settled ? query.data!.entries : null
  const total = settled ? query.data!.total : 0
  const listError = query.error
    ? query.error instanceof ApiError
      ? query.error.message
      : "Could not load the audit log."
    : null
  const busy = query.isFetching && !query.isError
  // Without these there are no filter choices, totals or timezone.
  // A refusal is already said once, by the list.
  const refused =
    facetsQuery.error instanceof ApiError && facetsQuery.error.status === 403
  const facetsError = facetsQuery.error && !refused
    ? facetsQuery.error instanceof ApiError
      ? facetsQuery.error.message
      : "Could not reach the server."
    : null

  useEffect(() => {
    if (settled && page > clampPage(page, total, AUDIT_PAGE_SIZE))
      setPage(clampPage(page, total, AUDIT_PAGE_SIZE))
  }, [settled, page, total])

  const totalPages = pageCount(total, AUDIT_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1
  const range = rows
    ? shownRange(currentPage - 1, rows.length, total, AUDIT_PAGE_SIZE)
    : null
  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const summary = facets ? summaryOf(facets) : null
  const actors = actorOptions(facets)
  const actions = actionOptions(facets)
  const entityTypes = entityTypeOptions(facets)
  const hasActiveFilters = hasFilters(filters)

  function change(patch: Partial<typeof emptyFilters>) {
    setFilters((current) => ({ ...current, ...patch }))
    setPage(0)
  }

  function applyRange(preset: string) {
    if (!facets) return
    setRangePreset(preset)
    change(presetRange(preset, facets.today))
  }

  function refresh() {
    setNotice(null)
    void query.refetch()
    void facetsQuery.refetch()
  }

  function clearFilters() {
    setFilters(emptyFilters)
    setRangePreset(ALL)
    setPage(0)
  }

  function openDetail(record: AuditEntry) {
    setDetailRecord(record)
    setDetailOpen(true)
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
              Audit Log
              <Badge variant="outline" className="rounded-full">
                <ScrollTextIcon aria-hidden="true" />
                Append-only
              </Badge>
            </h1>
            <p className="max-w-3xl text-sm text-muted-foreground">
              Read-only register built from <code>audit_log</code>. Every change
              records its actor, action, entity, reason and before/after data.
              Records cannot be edited or deleted.
            </p>
          </div>
          <Button variant="outline" onClick={refresh} disabled={busy}>
            <RefreshCwIcon
              data-icon="inline-start"
              className={busy ? "animate-spin" : undefined}
            />
            {busy ? "Refreshing" : "Refresh"}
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

        {facetsError ? (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          >
            <span>
              {facets ? "The filter choices could not be refreshed." : "The filters, totals and times could not be loaded."}{" "}
              {facetsError}
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void facetsQuery.refetch()}
              disabled={facetsQuery.isFetching}
            >
              Retry
            </Button>
          </div>
        ) : !facets && !refused ? (
          <p role="status" className="text-sm text-muted-foreground">
            Loading filters and totals…
          </p>
        ) : null}

        {summary ? (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <SummaryCard
              icon={<ScrollTextIcon aria-hidden="true" />}
              value={summary.total}
              label="Records"
              hint="Newest first"
            />
            <SummaryCard
              icon={<UsersIcon aria-hidden="true" />}
              value={summary.actors}
              label="Actors"
              hint={`${summary.system} by System`}
            />
            <SummaryCard
              icon={<UserRoundIcon aria-hidden="true" />}
              value={summary.byPeople}
              label="User actions"
              hint="Signed-in users"
            />
            <SummaryCard
              icon={<LayersIcon aria-hidden="true" />}
              value={summary.entityTypes}
              label="Record types"
              hint="Students, finance, admin"
            />
          </div>
        ) : null}

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle className="flex items-center gap-2">
                <FingerprintIcon
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                Register
              </CardTitle>
              <CardDescription>
                {settled
                  ? `${total} ${total === 1 ? "record" : "records"}${hasActiveFilters ? (total === 1 ? " matches" : " match") : ""}`
                  : listError
                    ? "The records could not be loaded."
                    : "Loading records…"}
              </CardDescription>
            </div>
          </CardHeader>

          <div className="border-b px-4 py-3 sm:px-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div className="relative lg:col-span-2">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={filters.search}
                  maxLength={100}
                  onChange={(event) => change({ search: event.target.value })}
                  placeholder="Search actor, action, reason or a full record ID"
                  aria-label="Search audit records"
                  className="pl-8"
                />
              </div>

              <Select
                items={rangeOptions}
                value={rangePreset}
                onValueChange={(value) => applyRange(value ?? ALL)}
                disabled={!facets}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="Filter by date range"
                >
                  <CalendarIcon
                    className="size-4 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {rangeOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="flex flex-col gap-1">
                <Input
                  type="date"
                  value={filters.from}
                  max={filters.to || undefined}
                  onChange={(event) => {
                    setRangePreset(ALL)
                    change({ from: event.target.value })
                  }}
                  aria-label="From date"
                />
              </div>

              <div className="flex flex-col gap-1">
                <Input
                  type="date"
                  value={filters.to}
                  min={filters.from || undefined}
                  onChange={(event) => {
                    setRangePreset(ALL)
                    change({ to: event.target.value })
                  }}
                  aria-label="To date"
                />
              </div>

              <div className="flex items-center">
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={clearFilters}
                  disabled={!hasActiveFilters}
                >
                  <XIcon data-icon="inline-start" />
                  Clear filters
                </Button>
              </div>

              <Select
                items={actors}
                value={filters.actor}
                onValueChange={(value) => change({ actor: value ?? ALL })}
              >
                <SelectTrigger className="w-full" aria-label="Filter by actor">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {actors.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={actions}
                value={filters.action}
                onValueChange={(value) => change({ action: value ?? ALL })}
              >
                <SelectTrigger className="w-full" aria-label="Filter by action">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {actions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={entityTypes}
                value={filters.entityType}
                onValueChange={(value) => change({ entityType: value ?? ALL })}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="Filter by record type"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {entityTypes.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {listError ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 px-4 py-16 text-center"
            >
              <TriangleAlertIcon
                className="size-5 text-destructive"
                aria-hidden="true"
              />
              <p className="text-sm text-destructive">{listError}</p>
              <Button variant="outline" size="sm" onClick={refresh}>
                Try again
              </Button>
            </div>
          ) : !rows ? (
            <AuditSkeleton />
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <ScrollTextIcon className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">
                  {hasActiveFilters ? "No records match" : "No records yet"}
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                  {hasActiveFilters
                    ? "Try a different search term, date range, actor, action or record type."
                    : "Changes made in the system appear here."}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={clearFilters}
                disabled={!hasActiveFilters}
              >
                Clear filters
              </Button>
            </div>
          ) : (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">
                      Timestamp
                    </TableHead>
                    <TableHead className="text-muted-foreground">
                      Actor
                    </TableHead>
                    <TableHead className="text-muted-foreground">
                      Action
                    </TableHead>
                    <TableHead className="text-muted-foreground">
                      Record
                    </TableHead>
                    <TableHead className="text-muted-foreground">
                      Reason
                    </TableHead>
                    <TableHead className="w-12 pr-4 text-right sm:pr-6">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((record) => (
                    <TableRow
                      key={record.id}
                      className="cursor-pointer"
                      onClick={() => openDetail(record)}
                    >
                      <TableCell className="py-3 pl-4 whitespace-nowrap text-muted-foreground sm:pl-6">
                        {entryTime(record.at, timeZone)}
                      </TableCell>
                      <TableCell>
                        {record.actorUserId === null ? (
                          <Badge variant="secondary" className="rounded-full">
                            <CpuIcon data-icon="inline-start" />
                            System
                          </Badge>
                        ) : (
                          <span className="text-sm">{record.actorName}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        <code className="rounded bg-muted px-1.5 py-0.5 text-xs">
                          {record.action}
                        </code>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm">
                            {entityTypeLabel(record.entityType)}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {shortId(record.entityId)}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="max-w-[280px] text-sm text-muted-foreground">
                        {record.reason ?? "—"}
                      </TableCell>
                      <TableCell className="pr-4 text-right sm:pr-6">
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`View details for ${record.action}`}
                          onClick={(event) => {
                            event.stopPropagation()
                            openDetail(record)
                          }}
                        >
                          <EyeIcon className="size-4" aria-hidden="true" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
                <p className="text-sm text-muted-foreground" aria-live="polite">
                  Showing{" "}
                  <span className="tabular-nums">
                    {range?.from}–{range?.to}
                  </span>{" "}
                  of <span className="tabular-nums">{total}</span>{" "}
                  {total === 1 ? "record" : "records"}
                </p>

                <Pagination className="mx-0 w-auto justify-start sm:justify-end">
                  <PaginationContent>
                    <PaginationItem>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setPage(Math.max(0, currentPage - 2))}
                        disabled={currentPage === 1}
                        aria-label="Go to previous page"
                      >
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
                        onClick={() =>
                          setPage(Math.min(totalPages - 1, currentPage))
                        }
                        disabled={currentPage === totalPages}
                        aria-label="Go to next page"
                      >
                        Next
                      </Button>
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              </div>
            </>
          )}

          <div className="flex items-start gap-2 border-t px-4 py-3 text-xs text-muted-foreground sm:px-6">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Update, delete and truncate are blocked on this register. Select a
              row to read the before and after data. Passwords, keys, tokens,
              card numbers and NIC values are never shown.
            </span>
          </div>
        </Card>
      </div>

      <AuditDetailSheet
        record={detailRecord}
        timeZone={timeZone}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onNotice={setNotice}
      />
    </main>
  )
}

function AuditSkeleton() {
  return (
    <div className="flex flex-col">
      {Array.from({ length: 6 }).map((_, index) => (
        <div
          key={index}
          className="flex items-center gap-4 border-b px-4 py-3 last:border-0 sm:px-6"
        >
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="h-3.5 w-36" />
          <Skeleton className="ml-auto h-3.5 w-24" />
        </div>
      ))}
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
  value: number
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
          {value}
        </span>
      </CardHeader>
      <div className="flex flex-col gap-0.5 px-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  )
}
