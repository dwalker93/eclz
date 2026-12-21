"use client"

import { useEffect, useState } from "react"

import { Button } from "@workspace/ui/components/button"
import { Card, CardDescription, CardHeader, CardTitle } from "@workspace/ui/components/card"
import { Input } from "@workspace/ui/components/input"
import { Pagination, PaginationContent, PaginationEllipsis, PaginationItem } from "@workspace/ui/components/pagination"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@workspace/ui/components/select"
import { Skeleton } from "@workspace/ui/components/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@workspace/ui/components/table"
import { ChevronLeftIcon, ChevronRightIcon, InfoIcon, LockIcon, PencilIcon, RefreshCwIcon, SearchIcon, SendIcon, TriangleAlertIcon, UsersIcon, XIcon } from "lucide-react"

import { CloseExamDialog } from "@/components/exams/exam-confirm-dialogs"
import { ExamModeBadge, ExamStatusBadge } from "@/components/exams/exam-status-badge"
import { EnterMarksDialog } from "@/components/results/enter-marks-dialog"
import { OverrideResultDialog } from "@/components/results/override-result-dialog"
import { ReleaseResultsDialog } from "@/components/results/release-results-dialog"
import { ResultDetailSheet } from "@/components/results/result-detail-sheet"
import { ResultSourceBadge, ResultStateBadge } from "@/components/results/result-status-badge"
import { useBranches } from "@/hooks/branches/use-branches"
import { branchFilterOptions } from "@/hooks/attendance/attendance-view"
import { useCourses } from "@/hooks/courses/use-courses"
import { clampPage, pageCount, shownRange } from "@/hooks/exams/exam-view"
import { ALL, EXAM_PICKER_LIMIT, RESULT_PAGE_SIZE, hasActiveFilters, marksText, resultActions, sourceLabels, stateLabels, visibilityLabels } from "@/hooks/results/results-view"
import type { ResultDetail, RosterRow } from "@/hooks/results/types"
import { useResultExams, useRoster } from "@/hooks/results/use-results"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"

type Dialog = { kind: "marks"; rows: RosterRow[] } | { kind: "override"; detail: ResultDetail } | { kind: "release" } | { kind: "close" }

const stateOptions = [{ value: ALL, label: "Any state" }, ...Object.entries(stateLabels).map(([value, label]) => ({ value, label }))]
const sourceOptions = [{ value: ALL, label: "Any source" }, ...Object.entries(sourceLabels).map(([value, label]) => ({ value, label }))]

/**
 * Results: pick a published or closed exam and see every enrolled student with their result, or without one yet. Marks of a paper exam are entered here;
 * an online exam's results come from the attempts. A manager sees only the results of their branches. Closing and releasing are done from this screen.
 */
export function ResultsDirectory() {
  const [pickerInput, setPickerInput] = useState("")
  const [pickerSearch, setPickerSearch] = useState("")
  const [examId, setExamId] = useState<string | null>(null)
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [courseId, setCourseId] = useState(ALL)
  const [branchId, setBranchId] = useState(ALL)
  const [state, setState] = useState(ALL)
  const [source, setSource] = useState(ALL)
  const [page, setPage] = useState(0)
  // The open student is a copy of the row it was opened from, so a refresh that moves or drops the row does not close the sheet under the reader.
  const [selected, setSelected] = useState<RosterRow | null>(null)
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])
  useEffect(() => {
    const t = window.setTimeout(() => setPickerSearch(pickerInput.trim()), 300)
    return () => window.clearTimeout(t)
  }, [pickerInput])

  const exams = useResultExams(pickerSearch)
  const branches = useBranches()
  const courses = useCourses()

  // Start on the first exam of the list, so the screen is not empty while there is something to show.
  useEffect(() => {
    if (examId === null && exams.data && !exams.isPlaceholderData && exams.data.exams.length > 0) setExamId(exams.data.exams[0]!.id)
  }, [examId, exams.data, exams.isPlaceholderData])

  const query = useRoster(examId ? { examId, page, search, courseId, branchId, state, source } : null)

  // Rows of another exam, page or filter are never shown while the right ones load.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const roster = settled ? query.data! : null
  const rows = roster?.rows ?? null
  const total = roster?.total ?? 0
  const totalPages = pageCount(total, RESULT_PAGE_SIZE)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total, RESULT_PAGE_SIZE)) setPage(clampPage(page, total, RESULT_PAGE_SIZE))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({ currentPage, totalPages, paginationItemsToDisplay: 5 })

  const anyFilter = hasActiveFilters({ search, courseId, branchId, state, source })
  const listError = query.error ? (query.error instanceof ApiError ? query.error.message : "Could not load the results.") : null
  const examsError = exams.error ? (exams.error instanceof ApiError ? exams.error.message : "Could not load the exams.") : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total, RESULT_PAGE_SIZE) : null
  const exam = roster?.exam ?? null
  const actions = roster ? resultActions(roster.exam, roster.summary, roster.canRelease) : null

  const pickerOptions = (() => {
    const list = (exams.data?.exams ?? []).map((e) => ({ value: e.id, label: `${e.title} · ${e.status === "closed" ? "closed" : "published"}` }))
    // The chosen exam stays selectable even when a search no longer lists it.
    if (exam && !list.some((o) => o.value === exam.id)) list.unshift({ value: exam.id, label: `${exam.title} · ${exam.status === "closed" ? "closed" : "published"}` })
    return list
  })()
  const courseOptions = [{ value: ALL, label: "All courses" }, ...(courses.data ?? []).map((c) => ({ value: c.id, label: `${c.name} · ${c.branch.name}` }))]
  const branchOptions = branchFilterOptions(branches.data)

  function chooseExam(id: string) {
    setExamId(id)
    setCourseId(ALL)
    setBranchId(ALL)
    setState(ALL)
    setSource(ALL)
    setInput("")
    setSearch("")
    setPage(0)
    setSelected(null)
  }

  function clearFilters() {
    setInput("")
    setSearch("")
    setCourseId(ALL)
    setBranchId(ALL)
    setState(ALL)
    setSource(ALL)
    setPage(0)
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Results</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Every student enrolled in an exam&apos;s courses, with their result or without one yet. Paper marks are entered here; an online exam&apos;s results come from
            the attempts. You see the results of your own branches.
          </p>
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
          <CardHeader className="flex flex-col gap-3 border-b px-4 py-4 sm:px-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input type="search" value={pickerInput} onChange={(e) => setPickerInput(e.target.value)} placeholder="Search exams by title" aria-label="Search exams" maxLength={100} className="pl-8" />
              </div>
              <Select items={pickerOptions} value={examId ?? ""} onValueChange={(v) => v && chooseExam(v)}>
                <SelectTrigger className="w-full" aria-label="Select exam">
                  <SelectValue placeholder={exams.isPending ? "Loading exams…" : "Select an exam"} />
                </SelectTrigger>
                <SelectContent>
                  {pickerOptions.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {examsError ? (
              <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
                <p>{examsError}</p>
                <Button variant="outline" size="sm" onClick={() => void exams.refetch()}>
                  Try again
                </Button>
              </div>
            ) : exams.data && exams.data.exams.length === 0 && !pickerSearch && examId === null ? (
              <p className="text-sm text-muted-foreground">No exam has been published yet, so there are no results to show.</p>
            ) : exams.data && exams.data.exams.length >= EXAM_PICKER_LIMIT && !pickerSearch ? (
              <p className="text-xs text-muted-foreground">Showing the latest {EXAM_PICKER_LIMIT} exams. Search by title to find an older one.</p>
            ) : null}
            {exam ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>{exam.title}</CardTitle>
                    <ExamModeBadge mode={exam.mode} />
                    <ExamStatusBadge status={exam.status} />
                  </div>
                  <CardDescription>
                    {exam.maxMarks ? `Out of ${exam.maxMarks}. ` : ""}
                    {visibilityLabels[exam.resultsVisibility]}.
                  </CardDescription>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
                    <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
                    {busy ? "Refreshing" : "Refresh"}
                  </Button>
                  {actions?.enterMarks && rows && rows.length > 0 ? (
                    <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "marks", rows })}>
                      <PencilIcon data-icon="inline-start" />
                      Enter marks
                    </Button>
                  ) : null}
                  {actions?.close ? (
                    <Button variant="outline" size="sm" onClick={() => setDialog({ kind: "close" })}>
                      <LockIcon data-icon="inline-start" />
                      Close exam
                    </Button>
                  ) : null}
                  {actions?.release ? (
                    <Button size="sm" onClick={() => setDialog({ kind: "release" })}>
                      <SendIcon data-icon="inline-start" />
                      Release results
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </CardHeader>

          {roster ? (
            <dl className="grid grid-cols-2 gap-px border-b bg-border sm:grid-cols-5">
              {[
                ["Students", String(roster.summary.students)],
                ["Entered", String(roster.summary.entered)],
                ["Not entered", String(roster.summary.notEntered)],
                ["Released", String(roster.summary.released)],
                ["Average / highest", roster.summary.average ? `${roster.summary.average} / ${roster.summary.highest}` : "–"],
              ].map(([label, value]) => (
                <div key={label} className="flex flex-col gap-0.5 bg-card px-4 py-3 sm:px-6">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="text-lg font-semibold tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
          ) : null}

          {examId ? (
            <>
              <div className="border-b px-4 py-3 sm:px-6">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
                  <div className="relative lg:col-span-1">
                    <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Student or number" aria-label="Search students" maxLength={100} className="pl-8" />
                  </div>
                  <FilterSelect label="Filter by course" value={courseId} options={courseOptions} onChange={(v) => { setCourseId(v); setPage(0) }} />
                  <FilterSelect label="Filter by branch" value={branchId} options={branchOptions} onChange={(v) => { setBranchId(v); setPage(0) }} />
                  <FilterSelect label="Filter by state" value={state} options={stateOptions} onChange={(v) => { setState(v); setPage(0) }} />
                  <FilterSelect label="Filter by source" value={source} options={sourceOptions} onChange={(v) => { setSource(v); setPage(0) }} />
                </div>
                <div className="mt-2 flex items-center justify-between gap-3">
                  <p className="text-xs text-muted-foreground">
                    {settled ? `${total} ${total === 1 ? "student matches" : "students match"} the current filters.` : listError ? "The results could not be loaded." : "Loading results…"}
                  </p>
                  <Button variant="outline" size="sm" onClick={clearFilters} disabled={!anyFilter && input.length === 0}>
                    Reset
                  </Button>
                </div>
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
                    <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">Student</TableHead>
                    <TableHead className="text-muted-foreground">Course</TableHead>
                    <TableHead className="text-right text-muted-foreground">Marks</TableHead>
                    <TableHead className="text-muted-foreground">Grade</TableHead>
                    <TableHead className="text-muted-foreground">State</TableHead>
                    <TableHead className="text-muted-foreground">Source</TableHead>
                    <TableHead className="w-20 pr-4 text-right sm:pr-6">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody aria-busy={busy}>
                  {!settled && !listError ? (
                    <ResultsTableSkeleton />
                  ) : rows && rows.length > 0 ? (
                    rows.map((r) => (
                      <TableRow key={r.studentId}>
                        <TableCell className="py-3 pl-4 sm:pl-6">
                          <button type="button" onClick={() => setSelected(r)} className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                            <span className="font-medium text-card-foreground hover:underline">{r.name}</span>
                            <span className="text-xs text-muted-foreground">{r.studentNo}</span>
                          </button>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {r.courseName}
                          <span className="block text-xs">{r.branchName}</span>
                        </TableCell>
                        <TableCell className="text-right text-sm tabular-nums">{marksText(r.marks, exam?.maxMarks ?? null)}</TableCell>
                        <TableCell className="text-sm">{r.grade ?? "–"}</TableCell>
                        <TableCell><ResultStateBadge state={r.state} /></TableCell>
                        <TableCell><ResultSourceBadge source={r.source} /></TableCell>
                        <TableCell className="pr-4 text-right sm:pr-6">
                          <Button variant="ghost" size="sm" onClick={() => setSelected(r)} aria-label={`View the result of ${r.name}`}>
                            View
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  ) : (
                    <TableRow>
                      <TableCell colSpan={7} className="h-64 text-center">
                        <div className="flex flex-col items-center gap-3">
                          <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                            {listError ? <TriangleAlertIcon className="size-5" aria-hidden="true" /> : <UsersIcon className="size-5" aria-hidden="true" />}
                          </div>
                          <div className="flex flex-col gap-1">
                            <p className="text-sm font-medium">{listError ? "The results could not be loaded" : "No students"}</p>
                            <p className="text-sm text-muted-foreground">
                              {listError ? "Use Try again above once the problem is fixed." : anyFilter ? "Try different filters." : "No student is enrolled in this exam's courses in your branches."}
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
                "The results could not be loaded"
              ) : range ? (
                <>
                  Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{range.total}</span> students
                </>
              ) : (
                "No students to show"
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
            </>
          ) : null}
        </Card>
      </div>

      <ResultDetailSheet
        exam={exam}
        row={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onEnterMarks={(row) => {
          setSelected(null)
          setDialog({ kind: "marks", rows: [row] })
        }}
        onOverride={(detail) => {
          setSelected(null)
          setDialog({ kind: "override", detail })
        }}
      />

      <EnterMarksDialog
        exam={exam}
        rows={dialog?.kind === "marks" ? dialog.rows : []}
        open={dialog?.kind === "marks"}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        onDone={setNotice}
      />
      <OverrideResultDialog
        detail={dialog?.kind === "override" ? dialog.detail : null}
        open={dialog?.kind === "override"}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        onDone={setNotice}
      />
      <ReleaseResultsDialog
        exam={exam}
        waiting={actions?.waiting ?? 0}
        open={dialog?.kind === "release"}
        onOpenChange={(open) => {
          if (!open) setDialog(null)
        }}
        onDone={setNotice}
      />
      <CloseExamDialog
        exam={exam ? { id: exam.id, title: exam.title } : null}
        open={dialog?.kind === "close"}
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

function ResultsTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6"><Skeleton className="h-3.5 w-40" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-28" /></TableCell>
          <TableCell><Skeleton className="ml-auto h-3.5 w-16" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-8" /></TableCell>
          <TableCell><Skeleton className="h-5 w-24 rounded-full" /></TableCell>
          <TableCell><Skeleton className="h-5 w-24 rounded-full" /></TableCell>
          <TableCell className="pr-4 sm:pr-6"><Skeleton className="ml-auto h-7 w-12 rounded-md" /></TableCell>
        </TableRow>
      ))}
    </>
  )
}
