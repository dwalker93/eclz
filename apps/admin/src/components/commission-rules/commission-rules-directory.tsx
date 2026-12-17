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
  CalendarClockIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CoinsIcon,
  EllipsisVerticalIcon,
  InfoIcon,
  ListIcon,
  PercentIcon,
  PlusIcon,
  PowerIcon,
  RefreshCwIcon,
  SearchIcon,
  StopCircleIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import {
  CommissionCalcTypeBadge,
  CommissionScopeBadge,
  CommissionStatusBadge,
} from "@/components/commission-rules/commission-rule-badge"
import { CommissionRuleDetailSheet } from "@/components/commission-rules/commission-rule-detail-sheet"
import { CommissionRuleFormDialog } from "@/components/commission-rules/commission-rule-form-dialog"
import {
  ALL,
  calcTypeFilterOptions,
  clampPage,
  hasActiveFilters,
  lecturerFilterOptions,
  COMMISSION_RULE_SEARCH_MAX,
  nextTab,
  pageCount,
  rateText,
  ruleTabs,
  scopeFilterOptions,
  scopeKindOf,
  scopeText,
  shownRange,
  statusLabels,
  summaryCards,
  tabCount,
  tabLabel,
} from "@/hooks/commission-rules/commission-rule-view"
import type {
  CommissionRuleRow,
  CommissionRuleTab,
} from "@/hooks/commission-rules/types"
import {
  useCommissionRules,
  useCommissionRuleSummary,
} from "@/hooks/commission-rules/use-commission-rules"
import { useLecturers } from "@/hooks/lecturers/use-lecturers"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const tabIcons: Record<CommissionRuleTab, ReactNode> = {
  active: <BadgeCheckIcon aria-hidden="true" />,
  scheduled: <CalendarClockIcon aria-hidden="true" />,
  ended: <StopCircleIcon aria-hidden="true" />,
  all: <ListIcon aria-hidden="true" />,
}

const cardIcons = {
  active: <BadgeCheckIcon aria-hidden="true" />,
  percent: <PercentIcon aria-hidden="true" />,
  fixed: <CoinsIcon aria-hidden="true" />,
  withoutRule: <TriangleAlertIcon aria-hidden="true" />,
} as const

/**
 * Commission rules: the counts, a tab for each standing, a search and three filters, a paged table, the detail sheet with its End, Delete and "Add a new rate"
 * actions, and the add dialog, all from the server. The standing is worked out by the server on the organization's day. Reading works with the module off;
 * adding, ending and deleting need it.
 */
export function CommissionRulesDirectory() {
  const [activeTab, setActiveTab] = useState<CommissionRuleTab>("active")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [lecturerId, setLecturerId] = useState(ALL)
  const [scope, setScope] = useState(ALL)
  const [calcType, setCalcType] = useState(ALL)
  const [page, setPage] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const [basedOn, setBasedOn] = useState<CommissionRuleRow | null>(null)
  // The rule open in the sheet, held as the row itself: a refresh that is still on its way (the organization's day rolled over) must not take it away mid-edit.
  const [selected, setSelected] = useState<CommissionRuleRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useCommissionRules({
    page,
    search,
    tab: activeTab,
    lecturerId,
    scope,
    calcType,
  })
  const summary = useCommissionRuleSummary()
  const lecturers = useLecturers()

  // Rows are shown (and can be acted on) only for an answer to the current question, never for the previous page kept on screen while the next loads.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.rules : null
  const total = query.data?.total ?? 0
  const totalPages = pageCount(total)
  const currentPage = Math.min(page, totalPages - 1) + 1
  const moduleOn = summary.data?.enabled === true
  const moduleOff = summary.data?.enabled === false

  // Once an answer settles, the open rule follows it: refreshed if it is still there, forgotten if it is not (ended out of the tab, deleted), so it cannot reopen later.
  useEffect(() => {
    if (!settled || selected === null) return
    const fresh = rows?.find((r) => r.id === selected.id) ?? null
    if (fresh === null) setSelected(null)
    else if (fresh !== selected) setSelected(fresh)
  }, [settled, rows, selected])

  // A page past the end (a filter narrowed the list, or rules ended) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total))
      setPage(clampPage(page, total))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const anyFilter = hasActiveFilters({ search, lecturerId, scope, calcType })
  const listError = query.error
    ? query.error instanceof ApiError
      ? query.error.message
      : "Could not load the commission rules."
    : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total) : null
  const lecturerOptions = lecturerFilterOptions(lecturers.data?.lecturers)

  function changeTab(tab: CommissionRuleTab) {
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
    setLecturerId(ALL)
    setScope(ALL)
    setCalcType(ALL)
    setPage(0)
  }

  function openAdd(from: CommissionRuleRow | null) {
    setBasedOn(from)
    setFormOpen(true)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextTab(activeTab, event.key)
    if (!next) return
    event.preventDefault()
    changeTab(next)
    document.getElementById(`cr-tab-${next}`)?.focus()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
              Commission Rules
              <Badge variant="outline" className="rounded-full">
                <CoinsIcon aria-hidden="true" />
                Optional module
              </Badge>
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              What the institute keeps from each lecturer&apos;s fees. The most
              specific rule active on the day the payment is verified applies: course, then
              subject and grade, then subject, then the lecturer&apos;s default.
            </p>
          </div>
          <Button
            onClick={() => openAdd(null)}
            disabled={!moduleOn}
            title={
              moduleOff ? "The commissions module is switched off." : undefined
            }
          >
            <PlusIcon data-icon="inline-start" />
            Add rule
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
                <CardTitle>The commissions module is off</CardTitle>
                <CardDescription>
                  Rules that already exist stay listed here. No commission is
                  accrued while the module is off, and adding, ending and
                  deleting rules are unavailable until it is switched on in the
                  organization settings.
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
              warn={card.warn}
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
          aria-label="Commission rule status"
          onKeyDown={handleTabKeyDown}
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1"
        >
          {ruleTabs.map((tab) => (
            <TabButton
              key={tab}
              id={`cr-tab-${tab}`}
              controls="cr-panel"
              isActive={activeTab === tab}
              icon={tabIcons[tab]}
              label={tabLabel(tab)}
              count={tabCount(summary.data, tab)}
              onClick={() => changeTab(tab)}
            />
          ))}
        </div>

        <Card
          id="cr-panel"
          role="tabpanel"
          aria-labelledby={`cr-tab-${activeTab}`}
          tabIndex={0}
          className="gap-0 py-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>
                {activeTab === "all" ? "All" : statusLabels[activeTab]} rules
              </CardTitle>
              <CardDescription>
                {query.data
                  ? `${total} ${total === 1 ? "rule matches" : "rules match"} the current filters.`
                  : "Loading rules…"}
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
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  maxLength={COMMISSION_RULE_SEARCH_MAX}
                  placeholder="Search by lecturer name"
                  aria-label="Search commission rules"
                  className="pl-8"
                />
              </div>

              <Select
                items={lecturerOptions}
                value={lecturerId}
                onValueChange={changeFilter(setLecturerId)}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="Filter by lecturer"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {lecturerOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={scopeFilterOptions}
                value={scope}
                onValueChange={changeFilter(setScope)}
              >
                <SelectTrigger className="w-full" aria-label="Filter by scope">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {scopeFilterOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <div className="flex items-center gap-2">
                <Select
                  items={calcTypeFilterOptions}
                  value={calcType}
                  onValueChange={changeFilter(setCalcType)}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-label="Filter by calculation"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {calcTypeFilterOptions.map((option) => (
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
            {lecturers.isError ? (
              <div
                role="alert"
                className="mt-2 flex items-center gap-3 text-xs text-destructive"
              >
                <p>Could not load the lecturers for the filter.</p>
                <Button
                  variant="outline"
                  size="xs"
                  onClick={() => void lecturers.refetch()}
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
                  Lecturer
                </TableHead>
                <TableHead className="text-muted-foreground">Applies to</TableHead>
                <TableHead className="text-muted-foreground">
                  Calculation
                </TableHead>
                <TableHead className="text-muted-foreground">Rate</TableHead>
                <TableHead className="text-muted-foreground">
                  Effective dates
                </TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="w-12 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              aria-busy={busy}
              className={query.isPlaceholderData ? "opacity-60" : undefined}
            >
              {query.isPending || query.isPlaceholderData ? (
                <RuleTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((rule) => (
                  <TableRow key={rule.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button
                        type="button"
                        onClick={() => setSelected(rule)}
                        className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        <span className="font-medium text-card-foreground hover:underline">
                          {rule.lecturerName}
                        </span>
                      </button>
                    </TableCell>

                    <TableCell>
                      <div className="flex max-w-[260px] flex-col gap-1">
                        <CommissionScopeBadge
                          kind={scopeKindOf(rule)}
                          className="w-fit"
                        />
                        <span
                          className="truncate text-xs text-muted-foreground"
                          title={scopeText(rule)}
                        >
                          {scopeText(rule)}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell>
                      <CommissionCalcTypeBadge calcType={rule.calcType} />
                    </TableCell>

                    <TableCell>
                      <span className="text-sm font-medium tabular-nums">
                        {rateText(rule.calcType, rule.commissionRate)}
                      </span>
                    </TableCell>

                    <TableCell className="text-muted-foreground">
                      <div className="flex flex-col">
                        <span>{formatDisplayDate(rule.effectiveFrom)}</span>
                        <span className="text-xs">
                          to{" "}
                          {rule.effectiveTo
                            ? formatDisplayDate(rule.effectiveTo)
                            : "open-ended"}
                        </span>
                      </div>
                    </TableCell>

                    <TableCell>
                      <CommissionStatusBadge status={rule.status} />
                    </TableCell>

                    <TableCell className="pr-4 text-right sm:pr-6">
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={`Actions for ${rule.lecturerName}, ${scopeText(rule)}`}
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
                              {rule.lecturerName}
                            </DropdownMenuLabel>
                            <DropdownMenuItem
                              onClick={() => setSelected(rule)}
                            >
                              <InfoIcon aria-hidden="true" />
                              View details
                            </DropdownMenuItem>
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
                        <CoinsIcon className="size-5" aria-hidden="true" />
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">
                          {listError
                            ? "The rules could not be loaded"
                            : activeTab === "all"
                              ? "No commission rules"
                              : `No ${statusLabels[activeTab].toLowerCase()} rules`}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {listError
                            ? "Use Try again above once the problem is fixed."
                            : anyFilter
                              ? "Try a different search term, lecturer, scope or calculation."
                              : activeTab === "active" || activeTab === "all"
                                ? "Add a rule to say what the institute keeps from a lecturer's fees."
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
                  of <span className="tabular-nums">{range.total}</span> rules
                </>
              ) : listError ? (
                "The rules could not be loaded"
              ) : settled ? (
                "No rules to show"
              ) : (
                "Loading rules…"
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
            A rate is never edited: end the rule from the day the new rate
            should start, then add the new one, so earnings already calculated
            keep the rule they used. Two rules of the same lecturer and scope
            cannot cover the same day. A lecturer with no rule active on the day
            a payment is verified earns the institute nothing from it. A rule&apos;s
            standing is worked out on the organization&apos;s day; the end date
            is the first day it no longer applies.
          </span>
        </div>
      </div>

      <CommissionRuleFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        basedOn={basedOn}
        onSaved={(message) => setNotice(message)}
      />

      <CommissionRuleDetailSheet
        rule={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        canChange={moduleOn}
        onNotice={(message) => setNotice(message)}
        onAddRate={(rule) => {
          setSelected(null)
          openAdd(rule)
        }}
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
  warn,
}: {
  icon: ReactNode
  value: number | null
  label: string
  hint: string
  warn?: boolean
}) {
  return (
    <Card size="sm" className="gap-1.5">
      <CardHeader className="flex flex-row items-center gap-2">
        <div
          className={
            warn
              ? "flex size-8 shrink-0 items-center justify-center rounded-sm bg-amber-500/15 text-amber-700 dark:text-amber-400 [&>svg]:size-4"
              : "flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary [&>svg]:size-4"
          }
        >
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

function RuleTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6">
            <Skeleton className="h-3.5 w-32" />
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-3 w-32" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-5 w-32 rounded-full" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-24" />
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3 w-16" />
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
