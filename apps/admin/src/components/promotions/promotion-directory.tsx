"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ChevronLeftIcon, ChevronRightIcon, GraduationCapIcon, InfoIcon, PlusIcon, RefreshCwIcon, TriangleAlertIcon, XIcon } from "lucide-react"

import { PromotionItemDialog } from "@/components/promotions/promotion-item-dialog"
import { ChangeDateDialog, ConfirmRunDialog, DiscardRunDialog } from "@/components/promotions/promotion-run-dialogs"
import { PromotionReviewSheet } from "@/components/promotions/promotion-review-sheet"
import { PromotionSetupDialog } from "@/components/promotions/promotion-setup-dialog"
import { PromotionStatusBadge } from "@/components/promotions/promotion-status-badge"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import { useOrganization } from "@/hooks/organization/use-organization"
import { formatInstant } from "@/hooks/payments/payment-view"
import { ALL, RUN_PAGE_SIZE, countsText, formatDay, statusLabels } from "@/hooks/promotions/promotions-view"
import type { ReviewItem, RunRow, StatusFilter } from "@/hooks/promotions/types"
import { usePromotionRuns } from "@/hooks/promotions/use-promotions"
import { ApiError } from "@/lib/api-client"

type Dialog =
  | { kind: "item"; run: RunRow; item: ReviewItem }
  | { kind: "date"; run: RunRow }
  | { kind: "discard"; run: RunRow }
  | { kind: "confirm"; run: RunRow }

const statusOptions = [{ value: ALL, label: "Any status" }, ...(Object.entries(statusLabels) as [string, string][]).map(([value, label]) => ({ value, label }))]

/**
 * Promotions: the yearly move of students up a grade. A run is drafted from the active class enrolments, reviewed item by item, then confirmed in one
 * step. The list shows every run; a draft opens for review, a finished one opens read-only. The server needs an all-branches `promotion.run`.
 */
export function PromotionDirectory() {
  const [status, setStatus] = useState<StatusFilter>("all")
  const [page, setPage] = useState(0)
  const [selected, setSelected] = useState<RunRow | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [setupOpen, setSetupOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const timeZone = useOrganization().data?.timezone ?? null

  const query = usePromotionRuns({ status, page })
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.runs : null
  const total = settled ? query.data!.total : 0
  const totalPages = pageCount(total, RUN_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1
  const listError = query.error ? (query.error instanceof ApiError ? query.error.message : "Could not load the runs.") : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total, RUN_PAGE_SIZE) : null
  const hasDraft = rows?.some((r) => r.status === "draft") ?? false

  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total, RUN_PAGE_SIZE)) setPage(clampPage(page, total, RUN_PAGE_SIZE))
  }, [query.data, query.isPlaceholderData, page, total])

  // The open run follows the list: after an action its counts or status change, and the sheet should show the new ones.
  const live = selected ? (rows?.find((r) => r.id === selected.id) ?? selected) : null

  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null)
  }
  const open = (run: RunRow) => {
    setNotice(null)
    setSelected(run)
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Promotions</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">The yearly move of students up a grade. Draft a run, review each item, then confirm: nothing changes for any student until you confirm. Every step is recorded in the audit trail.</p>
          </div>
          <Button onClick={() => { setNotice(null); setSetupOpen(true) }}>
            <PlusIcon data-icon="inline-start" />
            New run
          </Button>
        </div>

        {notice && selected === null ? (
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

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-col gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-col gap-1">
                <CardTitle>Runs</CardTitle>
                <CardDescription>{settled ? `${total} ${total === 1 ? "run" : "runs"}${hasDraft ? ", one is still a draft" : ""}.` : listError ? "The runs could not be loaded." : "Loading runs…"}</CardDescription>
              </div>
              <div className="flex items-center gap-2">
                <Select items={statusOptions} value={status} onValueChange={(v) => { setStatus((v ?? ALL) as StatusFilter); setPage(0) }}>
                  <SelectTrigger className="w-40" aria-label="Filter by status">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statusOptions.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
                  <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
                  {busy ? "Refreshing" : "Refresh"}
                </Button>
              </div>
            </div>
          </CardHeader>

          {listError ? (
            <div role="alert" className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6">
              <p>{listError}</p>
              <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
                Try again
              </Button>
            </div>
          ) : null}

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">Effective date</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Items</TableHead>
                <TableHead className="text-muted-foreground">Made by</TableHead>
                <TableHead className="w-24 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={busy}>
              {!settled && !listError ? (
                <RunsSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button type="button" onClick={() => open(r)} className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <span className="font-medium hover:underline">{formatDay(r.effectiveDate)}</span>
                        {r.note ? <span className="text-xs text-muted-foreground">{r.note}</span> : null}
                      </button>
                    </TableCell>
                    <TableCell>
                      <PromotionStatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="text-sm">
                      <div className="flex flex-col">
                        <span>
                          {r.items} {r.items === 1 ? "item" : "items"} · {r.students} {r.students === 1 ? "student" : "students"}
                        </span>
                        <span className="text-xs text-muted-foreground">{countsText(r.counts)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      <div className="flex flex-col">
                        <span>{r.performedBy}</span>
                        <span className="text-xs">{formatInstant(r.performedAt, timeZone)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="pr-4 text-right sm:pr-6">
                      <Button variant="ghost" size="sm" onClick={() => open(r)} aria-label={`${r.status === "draft" ? "Review" : "View"} the run for ${formatDay(r.effectiveDate)}`}>
                        {r.status === "draft" ? "Review" : "View"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={5} className="h-64 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        {listError ? <TriangleAlertIcon className="size-5" aria-hidden="true" /> : <GraduationCapIcon className="size-5" aria-hidden="true" />}
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">{listError ? "The runs could not be loaded" : "No runs"}</p>
                        <p className="text-sm text-muted-foreground">{listError ? "Use Try again above once the problem is fixed." : status !== "all" ? "No run has this status." : "Start a run when the school year ends."}</p>
                      </div>
                    </div>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-6">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {listError ? (
                "The runs could not be loaded"
              ) : range ? (
                <>
                  Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{range.total}</span> runs
                </>
              ) : (
                "No runs to show"
              )}
            </p>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" onClick={() => setPage(Math.max(0, currentPage - 2))} disabled={currentPage === 1 || busy} aria-label="Go to previous page">
                <ChevronLeftIcon aria-hidden="true" />
                Previous
              </Button>
              <span className="px-1 text-sm tabular-nums text-muted-foreground">
                {currentPage} / {totalPages}
              </span>
              <Button variant="ghost" size="sm" onClick={() => setPage(currentPage)} disabled={currentPage === totalPages || busy} aria-label="Go to next page">
                Next
                <ChevronRightIcon aria-hidden="true" />
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <PromotionReviewSheet
        run={live}
        open={selected !== null && dialog === null}
        onOpenChange={(o) => {
          if (!o) setSelected(null)
        }}
        notice={notice}
        onDismissNotice={() => setNotice(null)}
        onEditItem={(run, item) => setDialog({ kind: "item", run, item })}
        onDate={(run) => setDialog({ kind: "date", run })}
        onDiscard={(run) => setDialog({ kind: "discard", run })}
        onConfirm={(run) => setDialog({ kind: "confirm", run })}
      />

      <PromotionSetupDialog
        open={setupOpen}
        onOpenChange={setSetupOpen}
        onCreated={(runId, message) => {
          setNotice(message)
          // Open the new draft for review as soon as the list has it.
          setSelected({ id: runId, status: "draft", effectiveDate: "", performedAt: new Date().toISOString(), confirmedAt: null, note: null, performedBy: "", items: 0, students: 0, counts: { move: 0, stay: 0, skip: 0, needs_review: 0 }, revision: 0 })
        }}
      />
      <PromotionItemDialog runId={dialog?.kind === "item" ? dialog.run.id : ""} item={dialog?.kind === "item" ? dialog.item : null} open={dialog?.kind === "item"} onOpenChange={closeDialog} onDone={setNotice} />
      <ChangeDateDialog run={dialog?.kind === "date" ? dialog.run : null} open={dialog?.kind === "date"} onOpenChange={closeDialog} onDone={setNotice} />
      <DiscardRunDialog run={dialog?.kind === "discard" ? dialog.run : null} open={dialog?.kind === "discard"} onOpenChange={closeDialog} onDone={setNotice} />
      <ConfirmRunDialog run={dialog?.kind === "confirm" ? dialog.run : null} open={dialog?.kind === "confirm"} onOpenChange={closeDialog} onDone={setNotice} />
    </main>
  )
}

function RunsSkeleton() {
  return (
    <>
      {Array.from({ length: 4 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6"><Skeleton className="h-3.5 w-28" /></TableCell>
          <TableCell><Skeleton className="h-5 w-20 rounded-full" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-40" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-28" /></TableCell>
          <TableCell className="pr-4 sm:pr-6"><Skeleton className="ml-auto h-7 w-16 rounded-md" /></TableCell>
        </TableRow>
      ))}
    </>
  )
}
