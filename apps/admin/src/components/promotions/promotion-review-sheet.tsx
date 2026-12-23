"use client"

import { useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Input } from "@workspace/ui/components/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@workspace/ui/components/sheet"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { BadgeCheckIcon, CalendarIcon, ChevronLeftIcon, ChevronRightIcon, InfoIcon, PencilIcon, SearchIcon, Trash2Icon, XIcon } from "lucide-react"

import { PromotionStatusBadge } from "@/components/promotions/promotion-status-badge"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import { ALL, REVIEW_PAGE_SIZE, canConfirm, classText, confirmBlockedReason, countsText, decisionLabels, decisionOptions, formatDay, hasReviewFilters } from "@/hooks/promotions/promotions-view"
import type { DecisionFilter, ReviewItem, RunRow } from "@/hooks/promotions/types"
import { usePromotionReview } from "@/hooks/promotions/use-promotions"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"
import { ApiError } from "@/lib/api-client"

/**
 * One run for review: its header and counts, then the items one page at a time (search, decision filter). A draft can be edited item by item, have its
 * date changed, be discarded or be confirmed; a finished run is read-only. The sheet keeps the run it was opened with, and the result of an action
 * shows inside it, because the sheet comes back after each dialog.
 */
export function PromotionReviewSheet({
  run: opened,
  open,
  onOpenChange,
  notice,
  onDismissNotice,
  onEditItem,
  onDate,
  onDiscard,
  onConfirm,
}: {
  run: RunRow | null
  open: boolean
  onOpenChange: (open: boolean) => void
  notice: string | null
  onDismissNotice: () => void
  onEditItem: (run: RunRow, item: ReviewItem) => void
  onDate: (run: RunRow) => void
  onDiscard: (run: RunRow) => void
  onConfirm: (run: RunRow) => void
}) {
  const headerRef = useRef<HTMLDivElement>(null)
  const timeZone = useOrganization().data?.timezone ?? null
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [decision, setDecision] = useState<DecisionFilter>("all")
  const [page, setPage] = useState(0)

  // A different run starts from the first page with no filters.
  const runId = opened?.id ?? null
  useEffect(() => {
    setInput("")
    setSearch("")
    setDecision("all")
    setPage(0)
  }, [runId])

  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = usePromotionReview({ runId: open ? runId : null, search, decision, page })
  const settled = query.data !== undefined && !query.isPlaceholderData && query.data.run.id === runId
  const run = settled ? query.data!.run : opened
  const items = settled ? query.data!.items : null
  const total = settled ? query.data!.total : 0
  const totalPages = pageCount(total, REVIEW_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total, REVIEW_PAGE_SIZE)) setPage(clampPage(page, total, REVIEW_PAGE_SIZE))
  }, [query.data, query.isPlaceholderData, page, total])

  const draft = run?.status === "draft"
  const blocked = run ? confirmBlockedReason(run) : null
  const anyFilter = hasReviewFilters({ search, decision })
  const loadError = query.error ? (query.error instanceof ApiError ? query.error.message : "Could not load the run.") : null
  const range = items ? shownRange(currentPage - 1, items.length, total, REVIEW_PAGE_SIZE) : null
  const busy = query.isFetching && !query.isError

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" initialFocus={headerRef} className="w-full gap-0 overflow-y-auto p-0 data-[side=right]:w-full data-[side=right]:sm:max-w-4xl">
        {run ? (
          <>
            <SheetHeader ref={headerRef} tabIndex={-1} className="border-b p-6 pr-14 outline-none">
              <SheetTitle className="flex flex-wrap items-center gap-2 text-lg">
                {run.effectiveDate ? `Promotion effective ${formatDay(run.effectiveDate)}` : "Promotion run"}
                <PromotionStatusBadge status={run.status} />
              </SheetTitle>
              <SheetDescription>
                {run.students} {run.students === 1 ? "student" : "students"} · {run.items} {run.items === 1 ? "item" : "items"} · made by {run.performedBy} on {formatInstant(run.performedAt, timeZone)}
                {run.confirmedAt ? ` · confirmed ${formatInstant(run.confirmedAt, timeZone)}` : ""}
                {run.note ? ` · ${run.note}` : ""}
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-5 p-6">
              {notice ? (
                <div role="status" className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-3 py-2 text-sm">
                  <div className="flex items-start gap-2">
                    <InfoIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <span>{notice}</span>
                  </div>
                  <Button variant="ghost" size="icon-xs" onClick={onDismissNotice} aria-label="Dismiss notice">
                    <XIcon />
                  </Button>
                </div>
              ) : null}

              <section aria-label="Run summary" className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">{countsText(run.counts)}</p>
                {draft ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={() => onDate(run)}>
                      <CalendarIcon data-icon="inline-start" />
                      Change date
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => onDiscard(run)}>
                      <Trash2Icon data-icon="inline-start" />
                      Discard run
                    </Button>
                    <Button size="sm" disabled={!settled || !canConfirm(run)} onClick={() => onConfirm(run)}>
                      <BadgeCheckIcon data-icon="inline-start" />
                      Confirm promotion
                    </Button>
                    {blocked ? <span className="text-xs text-muted-foreground">{blocked}</span> : null}
                  </div>
                ) : null}
              </section>

              <section aria-label="Items" className="flex flex-col gap-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="relative">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Student name or number" aria-label="Search items" maxLength={100} className="pl-8" />
                  </div>
                  <Select items={decisionOptions()} value={decision} onValueChange={(v) => { setDecision((v ?? ALL) as DecisionFilter); setPage(0) }}>
                    <SelectTrigger className="w-full" aria-label="Filter by decision">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {decisionOptions().map((o) => (
                        <SelectItem key={o.value} value={o.value}>
                          {o.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {loadError ? (
                  <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
                    <span>{loadError}</span>
                    <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                      Try again
                    </Button>
                  </div>
                ) : null}

                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="text-muted-foreground">Student</TableHead>
                      <TableHead className="text-muted-foreground">Class</TableHead>
                      <TableHead className="text-muted-foreground">Decision</TableHead>
                      <TableHead className="w-20 text-right">
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody aria-busy={busy}>
                    {!settled && !loadError ? (
                      <ItemsSkeleton />
                    ) : items && items.length > 0 ? (
                      items.map((i) => (
                        <TableRow key={i.id}>
                          <TableCell className="py-3 align-top">
                            <div className="flex flex-col">
                              <span className="font-medium">{i.studentName}</span>
                              <span className="text-xs text-muted-foreground">
                                {i.studentNo} · {i.gradeFrom ?? "No grade"}
                                {i.gradeTo ? ` → ${i.gradeTo}` : ""}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="align-top text-sm">{i.from ? <ClassChange from={classText(i.from)} to={i.to ? classText(i.to) : null} /> : <span className="text-muted-foreground">No class enrolment</span>}</TableCell>
                          <TableCell className="align-top">
                            <div className="flex flex-col gap-1">
                              <Badge variant={i.decision === "needs_review" ? "destructive" : "secondary"} className="w-fit">
                                {decisionLabels[i.decision]}
                              </Badge>
                              {i.note ? <span className="text-xs text-muted-foreground">{i.note}</span> : null}
                            </div>
                          </TableCell>
                          <TableCell className="text-right align-top">
                            {draft ? (
                              <Button variant="ghost" size="sm" onClick={() => onEditItem(run, i)} aria-label={`Edit ${i.studentName}`}>
                                <PencilIcon data-icon="inline-start" />
                                Edit
                              </Button>
                            ) : null}
                          </TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={4} className="h-32 text-center text-sm text-muted-foreground">
                          {loadError ? "The items could not be loaded." : anyFilter ? "No items match the filters." : "This run has no items."}
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-sm text-muted-foreground" aria-live="polite">
                    {range ? (
                      <>
                        Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{range.total}</span> items
                      </>
                    ) : (
                      "No items to show"
                    )}
                  </p>
                  <div className="flex items-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => setPage(Math.max(0, currentPage - 2))} disabled={currentPage === 1 || busy} aria-label="Previous page of items">
                      <ChevronLeftIcon aria-hidden="true" />
                      Previous
                    </Button>
                    <span className="px-1 text-sm tabular-nums text-muted-foreground">
                      {currentPage} / {totalPages}
                    </span>
                    <Button variant="ghost" size="sm" onClick={() => setPage(currentPage)} disabled={currentPage === totalPages || busy} aria-label="Next page of items">
                      Next
                      <ChevronRightIcon aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </section>
            </div>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function ClassChange({ from, to }: { from: string; to: string | null }): ReactNode {
  return (
    <div className="flex flex-col">
      <span>{from}</span>
      {to ? <span className="text-xs text-muted-foreground">→ {to}</span> : null}
    </div>
  )
}

function ItemsSkeleton() {
  return (
    <>
      {Array.from({ length: 5 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3"><Skeleton className="h-3.5 w-40" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-36" /></TableCell>
          <TableCell><Skeleton className="h-5 w-24 rounded-full" /></TableCell>
          <TableCell><Skeleton className="ml-auto h-7 w-14 rounded-md" /></TableCell>
        </TableRow>
      ))}
    </>
  )
}
