"use client"

import { useEffect, useState } from "react"
import type { ReactNode } from "react"

import { Button } from "@workspace/ui/components/button"
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@workspace/ui/components/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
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
  BanIcon,
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  InfoIcon,
  MegaphoneIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { NoticeDeleteDialog } from "@/components/notices/notice-delete-dialog"
import { NoticeDetailSheet } from "@/components/notices/notice-detail-sheet"
import { NoticeFormDialog } from "@/components/notices/notice-form-dialog"
import { NoticeStatusBadge } from "@/components/notices/notice-status-badge"
import { RefreshFailedNotice } from "@/components/refresh-failed-notice"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import {
  ALL,
  audienceOptions,
  audienceSummary,
  branchLabel,
  emptyFilters,
  GLOBAL,
  hasFilters,
  NOTICE_PAGE_SIZE,
  stateOptions,
} from "@/hooks/notices/notice-view"
import type { NoticeRow } from "@/hooks/notices/types"
import { useNoticeBoard, useNoticeChoices } from "@/hooks/notices/use-notices"
import { formatInstant } from "@/hooks/payments/payment-view"
import { usePagination } from "@/hooks/use-pagination"

export function NoticeDirectory() {
  const [filters, setFilters] = useState(emptyFilters)
  /** 0-based. */
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<NoticeRow | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<NoticeRow | null>(null)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState<NoticeRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // The search asks the server once typing pauses.
  const [search, setSearch] = useState("")
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(filters.search), 300)
    return () => window.clearTimeout(timer)
  }, [filters.search])

  const choicesQuery = useNoticeChoices()
  const choices = choicesQuery.data
  const timeZone = choices?.timezone ?? null
  const query = useNoticeBoard({ ...filters, search, page })
  const settled = query.data !== undefined && !query.isPlaceholderData && search === filters.search
  const rows = settled ? query.data!.notices : null
  const total = settled ? query.data!.total : 0
  const counts = query.data?.counts
  const loadError = query.error?.message ?? null
  const busy = query.isFetching && !query.isError

  useEffect(() => {
    if (settled && page > clampPage(page, total, NOTICE_PAGE_SIZE)) setPage(clampPage(page, total, NOTICE_PAGE_SIZE))
  }, [settled, page, total])

  const totalPages = pageCount(total, NOTICE_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1
  const range = rows ? shownRange(currentPage - 1, rows.length, total, NOTICE_PAGE_SIZE) : null
  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const hasActiveFilters = hasFilters(filters)
  const branchItems = [
    { value: ALL, label: "Any branch" },
    ...(choices?.allBranches ? [{ value: GLOBAL, label: "All-branch notices" }] : []),
    ...(choices?.branches ?? []).map((b) => ({ value: b.id, label: b.name })),
  ]
  // The sheet shows the latest copy of the open notice while it is on the page.
  const open = rows?.find((r) => r.id === selected?.id) ?? selected

  function change(patch: Partial<typeof emptyFilters>) {
    setFilters((current) => ({ ...current, ...patch }))
    setPage(0)
  }

  function clearFilters() {
    setFilters(emptyFilters)
    setPage(0)
  }

  function openNotice(item: NoticeRow) {
    setSelected(item)
    setDetailOpen(true)
  }

  function openForm(item: NoticeRow | null) {
    setNotice(null)
    setEditing(item)
    setFormOpen(true)
  }

  function openDelete(item: NoticeRow) {
    setNotice(null)
    setDeleting(item)
    setDeleteOpen(true)
  }

  function refresh() {
    setNotice(null)
    void query.refetch()
    void choicesQuery.refetch()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Notices</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Write notices, schedule when they appear, and target them by
              branch, role, class, grade or student. Publishing sends no SMS,
              email or in-app alert.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => openForm(null)} disabled={!choices}>
              <PlusIcon data-icon="inline-start" />
              New notice
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <SummaryCard icon={<MegaphoneIcon aria-hidden="true" />} value={counts?.published} label="Published" hint="Visible to their audience" />
          <SummaryCard icon={<CalendarClockIcon aria-hidden="true" />} value={counts?.scheduled} label="Scheduled" hint="Publishes at a future time" />
          <SummaryCard icon={<BanIcon aria-hidden="true" />} value={counts?.expired} label="Expired" hint="Past the expiry date" />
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
              aria-label="Dismiss message"
            >
              <XIcon />
            </Button>
          </div>
        ) : null}

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>Notice board</CardTitle>
              <CardDescription>
                Search by title, text, author, branch or audience.{" "}
                {rows ? `${total} ${total === 1 ? "notice matches" : "notices match"}.` : ""}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={refresh} disabled={busy}>
              <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
              {busy ? "Refreshing" : "Refresh"}
            </Button>
          </CardHeader>

          {loadError && query.data ? (
            <RefreshFailedNotice what="notices" message={loadError} retrying={query.isFetching} onRetry={refresh} />
          ) : null}
          {choicesQuery.error && !loadError ? (
            <div role="alert" className="mx-4 my-3 flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm sm:mx-6">
              <TriangleAlertIcon className="size-4 shrink-0 text-destructive" aria-hidden="true" />
              <span>Writing and editing are unavailable. {choicesQuery.error.message} Use Refresh to try again.</span>
            </div>
          ) : null}

          <div className="border-b px-4 py-3 sm:px-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={filters.search}
                  maxLength={200}
                  onChange={(event) => change({ search: event.target.value })}
                  placeholder="Search notices"
                  aria-label="Search notices"
                  className="pl-8"
                />
              </div>

              <Select items={stateOptions} value={filters.state} onValueChange={(value) => change({ state: value ?? ALL })}>
                <SelectTrigger className="w-full" aria-label="Filter by state">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {stateOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select items={branchItems} value={filters.branch} onValueChange={(value) => change({ branch: value ?? ALL })}>
                <SelectTrigger className="w-full" aria-label="Filter by branch">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {branchItems.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select items={audienceOptions} value={filters.audience} onValueChange={(value) => change({ audience: value ?? "any" })}>
                <SelectTrigger className="w-full" aria-label="Filter by audience type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {audienceOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Button
                variant="outline"
                onClick={clearFilters}
                disabled={!hasActiveFilters}
                className="justify-self-start"
              >
                Reset
              </Button>
            </div>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">
                  Notice
                </TableHead>
                <TableHead className="text-muted-foreground">Author</TableHead>
                <TableHead className="text-muted-foreground">Branch</TableHead>
                <TableHead className="text-muted-foreground">
                  Publish / expiry
                </TableHead>
                <TableHead className="text-muted-foreground">
                  Audience
                </TableHead>
                <TableHead className="text-muted-foreground">State</TableHead>
                <TableHead className="w-12 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows === null ? (
                loadError && !query.data ? (
                  <TableRow>
                    <TableCell colSpan={7} className="h-48 text-center">
                      <div role="alert" className="flex flex-col items-center gap-3">
                        <p className="text-sm">{loadError}</p>
                        <Button variant="outline" size="sm" onClick={refresh} disabled={query.isFetching}>
                          Try again
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ) : loadError ? null : (
                  <NoticeTableSkeleton />
                )
              ) : rows.length > 0 ? (
                rows.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <div className="flex max-w-[340px] flex-col">
                        <button
                          type="button"
                          onClick={() => openNotice(item)}
                          className="w-fit max-w-full truncate text-left font-medium text-card-foreground hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {item.title}
                        </button>
                        <span className="truncate text-xs text-muted-foreground" title={item.body}>
                          {item.body}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="block max-w-[160px] truncate">{item.authorName}</span>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{branchLabel(item)}</TableCell>
                    <TableCell>
                      <div className="flex flex-col text-xs">
                        <span className={item.state === "scheduled" ? "text-sky-700 dark:text-sky-400" : "text-muted-foreground"}>
                          {item.state === "scheduled" ? "Publishes" : "Published"} {formatInstant(item.publishedAt, timeZone)}
                        </span>
                        <span className="text-muted-foreground">
                          {item.expiresAt ? `Expires ${formatInstant(item.expiresAt, timeZone)}` : "No expiry"}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <span className="block max-w-[220px] truncate" title={item.targets.map((t) => t.label).join(", ")}>
                        {audienceSummary(item.targets)}
                      </span>
                    </TableCell>
                    <TableCell>
                      <NoticeStatusBadge state={item.state} />
                    </TableCell>
                    <TableCell className="pr-4 text-right sm:pr-6">
                      <DropdownMenu>
                        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${item.title}`} />}>
                          <EllipsisVerticalIcon className="size-4" aria-hidden="true" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onClick={() => openNotice(item)}>
                            <EyeIcon aria-hidden="true" />
                            View notice
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openForm(item)} disabled={!choices}>
                            <PencilIcon aria-hidden="true" />
                            Edit notice
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onClick={() => openDelete(item)}>
                            <Trash2Icon aria-hidden="true" />
                            Delete notice
                          </DropdownMenuItem>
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
                        <MegaphoneIcon className="size-5" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">{hasActiveFilters ? "No notices match these filters" : "No notices yet"}</p>
                        <p className="text-sm text-muted-foreground">
                          {hasActiveFilters ? "Try a different search term, state or audience." : "Write the first one with New notice."}
                        </p>
                      </div>
                      {hasActiveFilters ? (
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
              {range && total > 0 ? (
                <>
                  Showing <span className="tabular-nums">{range.from}–{range.to}</span> of{" "}
                  <span className="tabular-nums">{total}</span> notices
                </>
              ) : rows ? (
                "No notices to show"
              ) : (
                ""
              )}
            </p>

            <Pagination className="mx-0 w-auto justify-start sm:justify-end">
              <PaginationContent>
                <PaginationItem>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setPage(currentPage - 2)}
                    disabled={currentPage === 1}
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
                    disabled={currentPage === totalPages}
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

      </div>

      <NoticeDetailSheet
        notice={open}
        timeZone={timeZone}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onEdit={openForm}
        onDelete={openDelete}
      />

      {choices ? (
        <NoticeFormDialog
          open={formOpen}
          onOpenChange={setFormOpen}
          notice={editing}
          choices={choices}
          onSaved={setNotice}
        />
      ) : null}

      <NoticeDeleteDialog notice={deleting} open={deleteOpen} onOpenChange={setDeleteOpen} onDeleted={setNotice} />
    </main>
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
        <span className="text-2xl font-semibold tabular-nums">{value ?? "—"}</span>
      </CardHeader>
      <div className="flex flex-col gap-0.5 px-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  )
}

function NoticeTableSkeleton() {
  return (
    <>
      {Array.from({ length: 4 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-56" />
              <Skeleton className="h-3 w-72" />
              <Skeleton className="h-5 w-40 rounded-full" />
            </div>
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-20" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-3 w-20" />
            </div>
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3 w-20" />
            </div>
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
