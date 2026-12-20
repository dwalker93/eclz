"use client"

import { useEffect, useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import { Input } from "@workspace/ui/components/input"
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from "@workspace/ui/components/pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import {
  BanIcon,
  CalendarCheckIcon,
  CalendarClockIcon,
  CalendarPlusIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardCheckIcon,
  EllipsisVerticalIcon,
  HistoryIcon,
  InfoIcon,
  RefreshCwIcon,
  SearchIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { CreateSessionDialog } from "@/components/attendance/create-session-dialog"
import { SessionRosterSheet } from "@/components/attendance/session-roster-sheet"
import {
  ALL,
  branchFilterOptions,
  clampPage,
  courseFilterOptions,
  dateRangeError,
  dayText,
  deliveryLabels,
  hasActiveFilters,
  markedText,
  nextTab,
  pageCount,
  sessionTabs,
  shownRange,
  countsKey,
  tabCount,
  tabLabel,
  tabLabels,
  timeRange,
} from "@/hooks/attendance/attendance-view"
import type { SessionRow, SessionTab } from "@/hooks/attendance/types"
import { useAttendanceOptions, useAttendanceSessions } from "@/hooks/attendance/use-attendance"
import { useOrganization } from "@/hooks/organization/use-organization"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"

const tabIcons: Record<SessionTab, ReactNode> = {
  today: <CalendarCheckIcon aria-hidden="true" />,
  upcoming: <CalendarClockIcon aria-hidden="true" />,
  past: <HistoryIcon aria-hidden="true" />,
  cancelled: <BanIcon aria-hidden="true" />,
}

/**
 * Attendance: a tab for each stretch of time with its count, a search, filters for branch, course and day, a paged list of sessions with how much of the
 * register is done, the register sheet and the create-session dialog, all from the server. A caller sees the sessions of the branches they may read, and
 * the marking, creating and cancelling controls only where they may mark.
 */
export function AttendanceDirectory() {
  const [activeTab, setActiveTab] = useState<SessionTab>("today")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [branchId, setBranchId] = useState(ALL)
  const [courseId, setCourseId] = useState(ALL)
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<SessionRow | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const rangeError = dateRangeError(from, to)
  const query = useAttendanceSessions({
    page,
    tab: activeTab,
    search,
    branchId,
    courseId,
    // A range that ends before it starts is not sent; the message below says why nothing changed.
    from: rangeError ? "" : from,
    to: rangeError ? "" : to,
  })
  const options = useAttendanceOptions()
  const organization = useOrganization().data
  const qrEnabled = organization?.enabledModules?.qr_attendance === true

  // Rows of another tab or page are never shown while the right ones load, so no action can be taken on a row that is not the one asked for.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.sessions : null
  const total = settled ? query.data!.total : 0
  // The tab counts belong to the filters that are applied, not to the tab or the page. While another branch, course, search or day range is loading, the
  // old counts are not shown under the new filters (as the rows are not); a new tab or page of the same filters keeps them.
  const currentCountsKey = countsKey({ search, branchId, courseId, from: rangeError ? "" : from, to: rangeError ? "" : to })
  const [shownCounts, setShownCounts] = useState<{ key: string; counts: NonNullable<typeof query.data>["counts"] } | null>(null)
  useEffect(() => {
    if (settled && query.data) setShownCounts({ key: currentCountsKey, counts: query.data.counts })
  }, [settled, query.data, currentCountsKey])
  const counts = shownCounts && shownCounts.key === currentCountsKey ? shownCounts.counts : undefined
  const totalPages = pageCount(total)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list, or sessions moved on) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total)) setPage(clampPage(page, total))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const anyFilter = hasActiveFilters({ search, branchId, courseId, from, to })
  const listError = query.error ? (query.error instanceof ApiError ? query.error.message : "Could not load the sessions.") : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total) : null
  const branchOptions = branchFilterOptions(options.data?.branches)
  const courseOptions = courseFilterOptions(options.data?.courses, branchId)

  function changeTab(tab: SessionTab) {
    setActiveTab(tab)
    setPage(0)
  }

  function changeBranch(value: string | null) {
    setBranchId(value ?? ALL)
    // A course of another branch no longer applies.
    setCourseId(ALL)
    setPage(0)
  }

  function changeCourse(value: string | null) {
    setCourseId(value ?? ALL)
    setPage(0)
  }

  function clearFilters() {
    setInput("")
    setSearch("")
    setBranchId(ALL)
    setCourseId(ALL)
    setFrom("")
    setTo("")
    setPage(0)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextTab(activeTab, event.key)
    if (!next) return
    event.preventDefault()
    changeTab(next)
    document.getElementById(`att-tab-${next}`)?.focus()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Attendance</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Open a session to see its register and mark who came. Marking opens on the day of the session; a cancelled session cannot be marked.
            </p>
          </div>
          {options.data?.canCreate ? (
            <Button onClick={() => setCreateOpen(true)}>
              <CalendarPlusIcon data-icon="inline-start" />
              Create session
            </Button>
          ) : null}
        </div>

        {notice ? (
          <div role="status" className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            <div className="flex items-start gap-2">
              <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span>{notice}</span>
            </div>
            <Button variant="ghost" size="icon-xs" onClick={() => setNotice(null)} aria-label="Dismiss notice">
              <XIcon />
            </Button>
          </div>
        ) : null}

        <div
          role="tablist"
          aria-label="Session day"
          onKeyDown={handleTabKeyDown}
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {sessionTabs.map((tab) => (
            <TabButton
              key={tab}
              id={`att-tab-${tab}`}
              controls="att-panel"
              isActive={activeTab === tab}
              icon={tabIcons[tab]}
              label={tabLabel(tab)}
              count={tabCount(counts, tab)}
              onClick={() => changeTab(tab)}
            />
          ))}
        </div>

        <Card
          id="att-panel"
          role="tabpanel"
          aria-labelledby={`att-tab-${activeTab}`}
          tabIndex={0}
          className="gap-0 py-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>{tabLabels[activeTab]} sessions</CardTitle>
              <CardDescription>
                {settled
                  ? `${total} ${total === 1 ? "session matches" : "sessions match"} the current filters.`
                  : listError
                    ? "The sessions could not be loaded."
                    : "Loading sessions…"}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
              <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
              {busy ? "Refreshing" : "Refresh"}
            </Button>
          </CardHeader>

          <div className="border-b px-4 py-3 sm:px-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  type="search"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="Search by course or topic"
                  aria-label="Search sessions"
                  maxLength={100}
                  className="pl-8"
                />
              </div>

              <Select items={branchOptions} value={branchId} onValueChange={changeBranch}>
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

              <Select items={courseOptions} value={courseId} onValueChange={changeCourse}>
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

              <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-3">
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  From
                  <Input
                    type="date"
                    value={from}
                    onChange={(e) => {
                      setFrom(e.target.value)
                      setPage(0)
                    }}
                    aria-label="From day"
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
                    aria-label="To day"
                    aria-invalid={rangeError ? true : undefined}
                    className="w-auto"
                  />
                </label>
                <Button variant="outline" onClick={clearFilters} disabled={!anyFilter && input.length === 0}>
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
              <div role="alert" className="mt-2 flex items-center gap-3 text-xs text-destructive">
                <p>Could not load the branches and courses for the filters.</p>
                <Button variant="outline" size="xs" onClick={() => void options.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null}
          </div>

          {listError ? (
            <div role="alert" className="flex items-center justify-between gap-3 border-b bg-destructive/5 px-4 py-3 text-sm text-destructive sm:px-6">
              <p>{listError}</p>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4 sm:pl-6">Class</TableHead>
                <TableHead>Day</TableHead>
                <TableHead>Branch</TableHead>
                <TableHead>Delivery</TableHead>
                <TableHead>Register</TableHead>
                <TableHead className="w-12 pr-4 sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {!settled && !listError ? (
                <SessionTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((s) => (
                  <TableRow key={s.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button
                        type="button"
                        onClick={() => setSelected(s)}
                        className="flex flex-col text-left focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="text-sm font-medium">{s.courseName}</span>
                        {s.topic ? <span className="text-xs text-muted-foreground">{s.topic}</span> : null}
                      </button>
                    </TableCell>
                    <TableCell className="text-sm">
                      <div className="flex flex-col">
                        <span>{dayText(s.sessionDate)}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">{timeRange(s)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{s.branchName}</TableCell>
                    <TableCell className="text-sm">{deliveryLabels[s.deliveryMode]}</TableCell>
                    <TableCell className="text-sm">
                      {s.status === "cancelled" ? (
                        <Badge variant="outline" className="rounded-full border-destructive/30 text-destructive">
                          Cancelled
                        </Badge>
                      ) : (
                        <div className="flex flex-col">
                          <span className="tabular-nums">{markedText(s)}</span>
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {s.present} present · {s.late} late · {s.absent} absent · {s.excused} excused
                          </span>
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="pr-4 sm:pr-6">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${s.courseName} on ${dayText(s.sessionDate)}`} />}
                        >
                          <EllipsisVerticalIcon />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuGroup>
                            <DropdownMenuLabel className="truncate">{s.courseName}</DropdownMenuLabel>
                            <DropdownMenuItem onClick={() => setSelected(s)}>
                              <ClipboardCheckIcon aria-hidden="true" />
                              {s.canMark && s.status !== "cancelled" ? "Open register" : "View register"}
                            </DropdownMenuItem>
                          </DropdownMenuGroup>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={6} className="h-64 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        {listError ? <TriangleAlertIcon className="size-5" aria-hidden="true" /> : <CalendarCheckIcon className="size-5" aria-hidden="true" />}
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">
                          {listError ? "The sessions could not be loaded" : `No ${tabLabels[activeTab].toLowerCase()} sessions`}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {listError
                            ? "Use Try again above once the problem is fixed."
                            : anyFilter
                              ? "Try a different search, branch, course or range of days."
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
                "The sessions could not be loaded"
              ) : range ? (
                <>
                  Showing{" "}
                  <span className="tabular-nums">
                    {range.from}–{range.to}
                  </span>{" "}
                  of <span className="tabular-nums">{range.total}</span> sessions
                </>
              ) : settled ? (
                "No sessions to show"
              ) : (
                "Loading sessions…"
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
            The register of a session is the students enrolled on its day. Marking again overwrites the earlier mark. The first absence of a student notifies their
            guardians once. You see the sessions of the branches you may read, and can mark only where you have the marking permission.
          </span>
        </div>
      </div>

      <SessionRosterSheet
        session={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        qrEnabled={qrEnabled}
        onNotice={setNotice}
      />
      <CreateSessionDialog open={createOpen} onOpenChange={setCreateOpen} options={options.data} onDone={setNotice} />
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

function SessionTableSkeleton() {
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
            <Skeleton className="h-3.5 w-24" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-16" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-28" />
          </TableCell>
          <TableCell className="pr-4 sm:pr-6">
            <Skeleton className="ml-auto size-7 rounded-md" />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}
