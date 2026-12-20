"use client"

import { useEffect, useState } from "react"

import { Badge } from "@workspace/ui/components/badge"
import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from "@workspace/ui/components/pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ChevronLeftIcon, ChevronRightIcon, CircleHelpIcon, ImageIcon, InfoIcon, PlusIcon, RefreshCwIcon, SearchIcon, TriangleAlertIcon, XIcon } from "lucide-react"

import { QuestionDetailSheet } from "@/components/question-bank/question-detail-sheet"
import { QuestionFormDialog } from "@/components/question-bank/question-form-dialog"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import { useLecturers } from "@/hooks/lecturers/use-lecturers"
import { BANK_PAGE_SIZE, hasActiveFilters, preview, usedText } from "@/hooks/question-bank/bank-view"
import type { BankDetail, BankRow } from "@/hooks/question-bank/types"
import { useQuestionBank } from "@/hooks/question-bank/use-bank"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"

const ALL = "all"

type Dialog = { kind: "create" } | { kind: "edit"; detail: BankDetail }

/**
 * Question Bank: every lecturer's multiple-choice questions, searched on the question and option text, with the exams that hold each one. Staff of all
 * branches see every lecturer's questions and an owning lecturer sees their own; a question has no branch. Adding and editing go through the dialog.
 */
export function QuestionBankDirectory() {
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [lecturerId, setLecturerId] = useState(ALL)
  const [page, setPage] = useState(0)
  // The open question is a copy of the row it was opened from, so a refresh that moves or drops the row does not close the sheet under the reader.
  const [selected, setSelected] = useState<BankRow | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useQuestionBank({ page, search, lecturerId })
  const lecturers = useLecturers()

  // Rows of another page or filter are never shown while the right ones load.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.questions : null
  const total = settled ? query.data!.total : 0
  const totalPages = pageCount(total, BANK_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list, or questions moved on) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total, BANK_PAGE_SIZE)) setPage(clampPage(page, total, BANK_PAGE_SIZE))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({ currentPage, totalPages, paginationItemsToDisplay: 5 })

  const anyFilter = hasActiveFilters({ search, lecturerId })
  const listError = query.error ? (query.error instanceof ApiError ? query.error.message : "Could not load the questions.") : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total, BANK_PAGE_SIZE) : null
  const lecturerOptions = [{ value: ALL, label: "All lecturers" }, ...(lecturers.data?.lecturers ?? []).map((l) => ({ value: l.id, label: l.fullName }))]

  function clearFilters() {
    setInput("")
    setSearch("")
    setLecturerId(ALL)
    setPage(0)
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Question Bank</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Multiple-choice questions, each owned by a lecturer. An exam draws on its own lecturer&apos;s questions, and freezes its copy when it is published.
            </p>
          </div>
          <Button onClick={() => setDialog({ kind: "create" })}>
            <PlusIcon data-icon="inline-start" />
            Add question
          </Button>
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

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>Questions</CardTitle>
              <CardDescription>
                {settled ? `${total} ${total === 1 ? "question matches" : "questions match"} the current filters.` : listError ? "The questions could not be loaded." : "Loading questions…"}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
              <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
              {busy ? "Refreshing" : "Refresh"}
            </Button>
          </CardHeader>

          <div className="border-b px-4 py-3 sm:px-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search the question or its options" aria-label="Search questions" maxLength={100} className="pl-8" />
              </div>
              <FilterSelect label="Filter by lecturer" value={lecturerId} options={lecturerOptions} onChange={(v) => { setLecturerId(v); setPage(0) }} />
            </div>
            <div className="mt-2 flex justify-end">
              <Button variant="outline" size="sm" onClick={clearFilters} disabled={!anyFilter && input.length === 0}>
                Reset
              </Button>
            </div>
            {lecturers.isError ? (
              <div role="alert" className="mt-2 flex items-center gap-3 text-xs text-destructive">
                <p>Could not load the lecturers for the filter.</p>
                <Button variant="outline" size="xs" onClick={() => void lecturers.refetch()}>
                  Try again
                </Button>
              </div>
            ) : null}
          </div>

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
                <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">Question</TableHead>
                <TableHead className="text-muted-foreground">Lecturer</TableHead>
                <TableHead className="text-right text-muted-foreground">Options</TableHead>
                <TableHead className="text-right text-muted-foreground">Marks</TableHead>
                <TableHead className="text-muted-foreground">Used</TableHead>
                <TableHead className="w-20 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={busy}>
              {!settled && !listError ? (
                <BankTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((q) => (
                  <TableRow key={q.id}>
                    <TableCell className="max-w-md py-3 pl-4 sm:pl-6">
                      <button type="button" onClick={() => setSelected(q)} className="flex items-start gap-2 text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <span className="font-medium text-card-foreground hover:underline">{preview(q.body)}</span>
                        {q.imageFileId ? (
                          <>
                            <ImageIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                            <span className="sr-only">(has an image)</span>
                          </>
                        ) : null}
                      </button>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{q.lecturerName}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{q.optionCount}</TableCell>
                    <TableCell className="text-right text-sm tabular-nums">{q.defaultMarks}</TableCell>
                    <TableCell>
                      <Badge variant="outline" className={q.usedInExams > 0 ? "rounded-full" : "rounded-full text-muted-foreground"}>
                        {usedText(q.usedInExams)}
                      </Badge>
                    </TableCell>
                    <TableCell className="pr-4 text-right sm:pr-6">
                      <Button variant="ghost" size="sm" onClick={() => setSelected(q)} aria-label={`View question: ${preview(q.body, 40)}`}>
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell colSpan={6} className="h-64 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        {listError ? <TriangleAlertIcon className="size-5" aria-hidden="true" /> : <CircleHelpIcon className="size-5" aria-hidden="true" />}
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">{listError ? "The questions could not be loaded" : "No questions"}</p>
                        <p className="text-sm text-muted-foreground">
                          {listError ? "Use Try again above once the problem is fixed." : anyFilter ? "Try a different search or lecturer." : "Add a question to get started."}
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
                "The questions could not be loaded"
              ) : range ? (
                <>
                  Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{range.total}</span> questions
                </>
              ) : (
                "No questions to show"
              )}
            </p>

            <Pagination className="mx-0 w-auto justify-start sm:justify-end">
              <PaginationContent>
                <PaginationItem>
                  <Button variant="ghost" size="sm" onClick={() => setPage(Math.max(0, currentPage - 2))} disabled={currentPage === 1 || busy} aria-label="Go to previous page">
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
                      <Button variant={isActive ? "outline" : "ghost"} size="icon-sm" onClick={() => setPage(pageNumber - 1)} disabled={busy} aria-current={isActive ? "page" : undefined} aria-label={`Go to page ${pageNumber}`} className="tabular-nums">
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
                  <Button variant="ghost" size="sm" onClick={() => setPage(currentPage)} disabled={currentPage === totalPages || busy} aria-label="Go to next page">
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
            Staff of every branch see all lecturers&apos; questions; a lecturer sees their own. Editing a question changes the draft exams that hold it, and never a
            published exam. Questions cannot be deleted yet, and images cannot be uploaded here yet.
          </span>
        </div>
      </div>

      <QuestionDetailSheet
        question={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onEdit={(detail) => {
          setSelected(null)
          setDialog({ kind: "edit", detail })
        }}
      />

      <QuestionFormDialog
        detail={dialog?.kind === "edit" ? dialog.detail : null}
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        onDone={setNotice}
      />
    </main>
  )
}

function FilterSelect({ label, value, options, onChange }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void }) {
  return (
    <Select items={options} value={value} onValueChange={(v) => onChange(v ?? ALL)}>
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
  )
}

function BankTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6"><Skeleton className="h-3.5 w-72" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-28" /></TableCell>
          <TableCell><Skeleton className="ml-auto h-3.5 w-6" /></TableCell>
          <TableCell><Skeleton className="ml-auto h-3.5 w-8" /></TableCell>
          <TableCell><Skeleton className="h-5 w-24 rounded-full" /></TableCell>
          <TableCell className="pr-4 sm:pr-6"><Skeleton className="ml-auto h-7 w-12 rounded-md" /></TableCell>
        </TableRow>
      ))}
    </>
  )
}
