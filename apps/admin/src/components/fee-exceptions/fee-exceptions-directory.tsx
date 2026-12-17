"use client"

import { useEffect, useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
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
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisVerticalIcon,
  InfoIcon,
  PercentIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  RepeatIcon,
  SearchIcon,
  StopCircleIcon,
  XIcon,
} from "lucide-react"

import { FeeExceptionDetailSheet } from "@/components/fee-exceptions/fee-exception-detail-sheet"
import { FeeExceptionFormDialog } from "@/components/fee-exceptions/fee-exception-form-dialog"
import {
  FeeExceptionKindBadge,
  FeeExceptionStatusBadge,
} from "@/components/fee-exceptions/fee-exception-status-badge"
import { useCourses } from "@/hooks/courses/use-courses"
import {
  ALL,
  FEE_EXCEPTION_SEARCH_MAX,
  clampPage,
  courseFilterOptions,
  effectText,
  hasActiveFilters,
  kindFilterOptions,
  nextTab,
  pageCount,
  shownRange,
  statusLabels,
  statusTabs,
  summaryCards,
  tabCount,
  tabLabel,
} from "@/hooks/fee-exceptions/fee-exception-view"
import type { FeeExceptionRow, FeeExceptionStatus } from "@/hooks/fee-exceptions/types"
import {
  useFeeExceptions,
  useFeeExceptionSummary,
} from "@/hooks/fee-exceptions/use-fee-exceptions"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const statusIcons: Record<FeeExceptionStatus, ReactNode> = {
  active: <BadgeCheckIcon aria-hidden="true" />,
  scheduled: <CalendarClockIcon aria-hidden="true" />,
  ended: <StopCircleIcon aria-hidden="true" />,
}

const cardIcons = {
  active: <BadgeCheckIcon aria-hidden="true" />,
  alternateOptions: <RepeatIcon aria-hidden="true" />,
  discounts: <PercentIcon aria-hidden="true" />,
  notApplying: <CalendarClockIcon aria-hidden="true" />,
} as const

/**
 * Fee exceptions: the counts, a tab for each standing, a search and two filters, a paged table, the detail sheet with its End action, and the add dialog,
 * all from the server. The standing is worked out by the server on the organization's day. Reading works with the module off; adding and ending need it.
 */
export function FeeExceptionsDirectory() {
  const [activeTab, setActiveTab] = useState<FeeExceptionStatus>("active")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [courseId, setCourseId] = useState(ALL)
  const [kind, setKind] = useState(ALL)
  const [page, setPage] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  // The exception open in the sheet, held as the row itself: a refresh still on its way (the organization's day rolled over) must not take it away while an End form is open.
  const [selected, setSelected] = useState<FeeExceptionRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useFeeExceptions({
    page,
    search,
    status: activeTab,
    courseId,
    kind,
  })
  const summary = useFeeExceptionSummary()
  const courses = useCourses()

  // While the answer for a new tab, search or filter is on its way, the query keeps the previous answer for the page count only. Its rows, count and range
  // belong to another question, so none of them is shown or can be opened as if it were this one's.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.exceptions : null
  const total = query.data?.total ?? 0
  const totalPages = pageCount(total)
  const currentPage = Math.min(page, totalPages - 1) + 1
  const moduleOn = summary.data?.enabled === true
  const moduleOff = summary.data?.enabled === false

  // Once an answer settles, the open exception follows it: refreshed if it is still there, forgotten if it is not (ended out of the tab, removed), so it cannot reopen later.
  useEffect(() => {
    if (!settled || selected === null) return
    const fresh = rows?.find((r) => r.id === selected.id) ?? null
    if (fresh === null) setSelected(null)
    else if (fresh !== selected) setSelected(fresh)
  }, [settled, rows, selected])

  // A page past the end (a filter narrowed the list, or exceptions ended) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total))
      setPage(clampPage(page, total))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const anyFilter = hasActiveFilters({ search, courseId, kind })
  const listError = query.error
    ? query.error instanceof ApiError
      ? query.error.message
      : "Could not load the fee exceptions."
    : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total) : null
  const courseOptions = courseFilterOptions(courses.data)
  const coursesError = courses.isError
    ? courses.error instanceof ApiError
      ? courses.error.message
      : "Could not load the courses."
    : null

  function changeTab(tab: FeeExceptionStatus) {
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
    setCourseId(ALL)
    setKind(ALL)
    setPage(0)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextTab(activeTab, event.key)
    if (!next) return
    event.preventDefault()
    changeTab(next)
    document.getElementById(`fex-tab-${next}`)?.focus()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
              Fee Exceptions
              <Badge variant="outline" className="rounded-full">
                <PercentIcon aria-hidden="true" />
                Optional module
              </Badge>
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Discounts and alternate fee options attached to a student&apos;s
              enrolment. The next billing run applies the ones that are active.
            </p>
          </div>
          <Button
            onClick={() => setFormOpen(true)}
            disabled={!moduleOn}
            title={
              moduleOff
                ? "The fee exceptions module is switched off."
                : undefined
            }
          >
            <PlusIcon data-icon="inline-start" />
            Add exception
          </Button>
        </div>

        {moduleOff ? (
          <Card className="gap-0 py-0">
            <CardHeader className="flex flex-row items-center gap-3 px-4 py-4 sm:px-6">
              <PowerIcon
                className="size-5 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div className="flex flex-col gap-0.5">
                <CardTitle>The fee exceptions module is off</CardTitle>
                <CardDescription>
                  Exceptions that already exist keep applying to billing and
                  stay listed here. Adding and ending exceptions are unavailable
                  until the module is switched on.
                </CardDescription>
              </div>
            </CardHeader>
          </Card>
        ) : null}

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {summaryCards(summary.data).map((card) => (
            <SummaryCard
              key={card.key}
              icon={cardIcons[card.key]}
              value={card.value}
              label={card.label}
              hint={card.hint}
            />
          ))}
        </div>
        {summary.isError && !summary.data ? (
          <div
            role="alert"
            className="flex items-center gap-3 text-sm text-destructive"
          >
            <p>Could not load the counts.</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void summary.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : null}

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
          aria-label="Fee exception status"
          onKeyDown={handleTabKeyDown}
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {statusTabs.map((status) => (
            <TabButton
              key={status}
              id={`fex-tab-${status}`}
              controls="fex-panel"
              isActive={activeTab === status}
              icon={statusIcons[status]}
              label={tabLabel(status)}
              count={tabCount(summary.data, status)}
              onClick={() => changeTab(status)}
            />
          ))}
        </div>

        <Card
          id="fex-panel"
          role="tabpanel"
          aria-labelledby={`fex-tab-${activeTab}`}
          tabIndex={0}
          className="gap-0 py-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>{statusLabels[activeTab]} exceptions</CardTitle>
              <CardDescription>
                {settled
                  ? `${total} ${total === 1 ? "exception matches" : "exceptions match"} the current filters.`
                  : listError
                    ? "The exceptions could not be loaded."
                    : "Loading exceptions…"}
              </CardDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void query.refetch()
                void summary.refetch()
              }}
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
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative lg:col-span-2">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  maxLength={FEE_EXCEPTION_SEARCH_MAX}
                  placeholder="Search by student name or number"
                  aria-label="Search fee exceptions"
                  className="pl-8"
                />
              </div>

              <Select
                items={courseOptions}
                value={courseId}
                onValueChange={changeFilter(setCourseId)}
              >
                <SelectTrigger className="w-full" aria-label="Filter by course">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {courseOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="flex items-center gap-2">
                <Select
                  items={kindFilterOptions}
                  value={kind}
                  onValueChange={changeFilter(setKind)}
                >
                  <SelectTrigger className="w-full" aria-label="Filter by kind">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {kindFilterOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  onClick={clearFilters}
                  disabled={!anyFilter && input.length === 0}
                >
                  Reset
                </Button>
              </div>
            </div>
          </div>

          {coursesError ? (
            <div
              role="alert"
              className="flex flex-wrap items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6"
            >
              <p>
                Could not load the courses for the course filter.{" "}
                {coursesError}
                {courseOptions.length > 1
                  ? " The list shown may be out of date."
                  : ""}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void courses.refetch()}
                disabled={courses.isFetching}
              >
                {courses.isFetching ? "Retrying" : "Try again"}
              </Button>
            </div>
          ) : null}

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
                <TableHead className="text-muted-foreground">
                  Course / branch
                </TableHead>
                <TableHead className="text-muted-foreground">Kind</TableHead>
                <TableHead className="text-muted-foreground">Effect</TableHead>
                <TableHead className="text-muted-foreground">
                  Effective dates
                </TableHead>
                <TableHead className="text-muted-foreground">Reason</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="w-12 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              aria-busy={busy}
            >
              {query.isPending || query.isPlaceholderData ? (
                <ExceptionTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((exception) => (
                  <TableRow key={exception.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button
                        type="button"
                        onClick={() => setSelected(exception)}
                        className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="font-medium text-card-foreground hover:underline">
                          {exception.studentName}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {exception.studentNo}
                        </span>
                      </button>
                    </TableCell>

                    <TableCell>
                      <div className="flex max-w-[240px] flex-col">
                        <span className="truncate">{exception.courseName}</span>
                        <span className="truncate text-xs text-muted-foreground">
                          {exception.branchName}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell>
                      <FeeExceptionKindBadge kind={exception.kind} />
                    </TableCell>

                    <TableCell>
                      <span className="text-sm">{effectText(exception)}</span>
                    </TableCell>

                    <TableCell className="text-muted-foreground">
                      <div className="flex flex-col">
                        <span>{formatDisplayDate(exception.effectiveFrom)}</span>
                        <span className="text-xs">
                          to{" "}
                          {exception.effectiveTo
                            ? formatDisplayDate(exception.effectiveTo)
                            : "open-ended"}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell>
                      <span
                        className="line-clamp-2 max-w-[220px] text-sm text-muted-foreground"
                        title={exception.reason}
                      >
                        {exception.reason}
                      </span>
                    </TableCell>

                    <TableCell>
                      <FeeExceptionStatusBadge status={exception.status} />
                    </TableCell>

                    <TableCell className="pr-4 text-right sm:pr-6">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Actions for ${exception.studentName}`}
                            />
                          }
                        >
                          <EllipsisVerticalIcon
                            className="size-4"
                            aria-hidden="true"
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuLabel className="truncate">
                            {exception.studentName}
                          </DropdownMenuLabel>
                          <DropdownMenuItem
                            onClick={() => setSelected(exception)}
                          >
                            <InfoIcon aria-hidden="true" />
                            View details
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={8} className="h-64 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        <PercentIcon className="size-5" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">
                          {listError
                            ? "The exceptions could not be loaded"
                            : `No ${statusLabels[activeTab].toLowerCase()} exceptions`}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {listError
                            ? "Use Try again above once the problem is fixed."
                            : anyFilter
                              ? "Try a different search term, course or kind."
                              : activeTab === "active"
                                ? "Add an exception to give a student a discount or another fee option."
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
                  exceptions
                </>
              ) : listError ? (
                "The exceptions could not be loaded"
              ) : settled ? (
                "No exceptions to show"
              ) : (
                "Loading exceptions…"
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
            Exceptions attach to an enrolment, and an alternate fee option must
            be another recurring option of the same class on the same billing
            cycle. An exception&apos;s standing is worked out on the
            organization&apos;s day; the end date is the first day it no longer
            applies. You see the exceptions of the branches you can override
            fees in.
          </span>
        </div>
      </div>

      <FeeExceptionFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        onSaved={(message) => setNotice(message)}
      />

      <FeeExceptionDetailSheet
        exception={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        canEnd={moduleOn}
        onNotice={(message) => setNotice(message)}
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

function SummaryCard({
  icon,
  value,
  label,
  hint,
}: {
  icon: ReactNode
  value: number | null
  label: string
  hint: string
}) {
  return (
    <Card size="sm" className="gap-1.5">
      <CardHeader className="flex flex-row items-center gap-2">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary [&>svg]:size-4">
          {icon}
        </div>
        {value === null ? (
          <Skeleton className="h-7 w-10" />
        ) : (
          <span className="truncate text-2xl font-semibold tabular-nums">
            {value}
          </span>
        )}
      </CardHeader>
      <div className="flex flex-col gap-0.5 px-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  )
}

function ExceptionTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-20" />
            </div>
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-24" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-5 w-32 rounded-full" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-32" />
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3 w-16" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-40" />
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
