"use client"

import { useEffect, useState } from "react"
import type { KeyboardEvent, ReactNode } from "react"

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
  ChevronLeftIcon,
  ChevronRightIcon,
  ClipboardListIcon,
  FileEditIcon,
  InfoIcon,
  LayersIcon,
  LockIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  SendIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react"

import { ExamDetailSheet } from "@/components/exams/exam-detail-sheet"
import { ExamFormDialog } from "@/components/exams/exam-form-dialog"
import { CloseExamDialog, PublishExamDialog } from "@/components/exams/exam-confirm-dialogs"
import { ExamQuestionsDialog } from "@/components/exams/exam-questions-dialog"
import { ExamModeBadge, ExamStatusBadge } from "@/components/exams/exam-status-badge"
import { useBranches } from "@/hooks/branches/use-branches"
import { useCourses } from "@/hooks/courses/use-courses"
import {
  ALL,
  clampPage,
  coursesText,
  examTabs,
  hasActiveFilters,
  modeLabels,
  nextTab,
  pageCount,
  shownRange,
  statusLabels,
  tabCount,
  tabLabel,
  whenText,
} from "@/hooks/exams/exam-view"
import type { ExamDetail, ExamRow, ExamTab } from "@/hooks/exams/types"
import { useExams } from "@/hooks/exams/use-exams"
import { useOrganization } from "@/hooks/organization/use-organization"
import { branchFilterOptions } from "@/hooks/payments/payment-view"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate } from "@/lib/students-data"

const tabIcons: Record<ExamTab, ReactNode> = {
  all: <LayersIcon aria-hidden="true" />,
  draft: <FileEditIcon aria-hidden="true" />,
  published: <SendIcon aria-hidden="true" />,
  closed: <LockIcon aria-hidden="true" />,
}

type Action =
  | { kind: "questions"; detail: ExamDetail }
  | { kind: "publish"; exam: ExamRow }
  | { kind: "close"; exam: ExamRow }
  | { kind: "create" }

const modeOptions = [
  { value: ALL, label: "All kinds" },
  { value: "online_mcq", label: modeLabels.online_mcq },
  { value: "paper", label: modeLabels.paper },
]

/**
 * Exams: a tab for each standing with its count, a search on the title, filters for kind, course and branch, a paged table, the detail sheet and the
 * authoring steps (create a draft, choose its questions, publish, close), all from the server. A caller sees the exams attached to courses of their
 * branches and the exams they own.
 */
export function ExamDirectory() {
  const [activeTab, setActiveTab] = useState<ExamTab>("all")
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [mode, setMode] = useState(ALL)
  const [courseId, setCourseId] = useState(ALL)
  const [branchId, setBranchId] = useState(ALL)
  const [page, setPage] = useState(0)
  // The open exam is a copy of the row it was opened from, so a refresh that moves or drops the row does not close the sheet under the reader.
  const [selected, setSelected] = useState<ExamRow | null>(null)
  const [action, setAction] = useState<Action | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const timeZone = useOrganization().data?.timezone ?? null

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useExams({ page, tab: activeTab, search, mode, courseId, branchId })
  const branches = useBranches()
  const courses = useCourses()

  // Rows of another tab or page are never shown while the right ones load.
  const settled = query.data !== undefined && !query.isPlaceholderData
  const rows = settled ? query.data!.exams : null
  const total = settled ? query.data!.total : 0
  const counts = query.data?.counts
  const totalPages = pageCount(total)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list, or exams moved on) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total)) setPage(clampPage(page, total))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({ currentPage, totalPages, paginationItemsToDisplay: 5 })

  const anyFilter = hasActiveFilters({ search, mode, courseId, branchId })
  const listError = query.error ? (query.error instanceof ApiError ? query.error.message : "Could not load the exams.") : null
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total) : null
  const branchOptions = branchFilterOptions(branches.data)
  const courseOptions = [
    { value: ALL, label: "All courses" },
    ...(courses.data ?? []).map((c) => ({ value: c.id, label: `${c.name} · ${c.branch.name}` })),
  ]

  function changeTab(tab: ExamTab) {
    setActiveTab(tab)
    setPage(0)
  }

  function clearFilters() {
    setInput("")
    setSearch("")
    setMode(ALL)
    setCourseId(ALL)
    setBranchId(ALL)
    setPage(0)
  }

  function act(next: Action) {
    setSelected(null)
    setAction(next)
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextTab(activeTab, event.key)
    if (!next) return
    event.preventDefault()
    changeTab(next)
    document.getElementById(`exam-tab-${next}`)?.focus()
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Exams</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Online MCQ exams and paper exams. An exam starts as a draft; once published its questions are frozen, and closing it ends it for every student.
            </p>
          </div>
          <Button onClick={() => setAction({ kind: "create" })}>
            <PlusIcon data-icon="inline-start" />
            Create exam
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

        <div role="tablist" aria-label="Exam status" onKeyDown={handleTabKeyDown} className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border bg-muted/40 p-1">
          {examTabs.map((tab) => (
            <TabButton
              key={tab}
              id={`exam-tab-${tab}`}
              controls="exam-panel"
              isActive={activeTab === tab}
              icon={tabIcons[tab]}
              label={tabLabel(tab)}
              count={tabCount(counts, tab)}
              onClick={() => changeTab(tab)}
            />
          ))}
        </div>

        <Card id="exam-panel" role="tabpanel" aria-labelledby={`exam-tab-${activeTab}`} tabIndex={0} className="gap-0 py-0 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>{activeTab === "all" ? "All exams" : `${statusLabels[activeTab]} exams`}</CardTitle>
              <CardDescription>
                {settled ? `${total} ${total === 1 ? "exam matches" : "exams match"} the current filters.` : listError ? "The exams could not be loaded." : "Loading exams…"}
              </CardDescription>
            </div>
            <Button variant="ghost" size="sm" onClick={() => void query.refetch()} disabled={busy}>
              <RefreshCwIcon data-icon="inline-start" className={busy ? "animate-spin" : undefined} />
              {busy ? "Refreshing" : "Refresh"}
            </Button>
          </CardHeader>

          <div className="border-b px-4 py-3 sm:px-6">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="relative">
                <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input type="search" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Search by title" aria-label="Search exams" maxLength={100} className="pl-8" />
              </div>
              <FilterSelect label="Filter by kind" value={mode} options={modeOptions} onChange={(v) => { setMode(v); setPage(0) }} />
              <FilterSelect label="Filter by course" value={courseId} options={courseOptions} onChange={(v) => { setCourseId(v); setPage(0) }} />
              <FilterSelect label="Filter by branch" value={branchId} options={branchOptions} onChange={(v) => { setBranchId(v); setPage(0) }} />
            </div>
            <div className="mt-2 flex justify-end">
              <Button variant="outline" size="sm" onClick={clearFilters} disabled={!anyFilter && input.length === 0}>
                Reset
              </Button>
            </div>
            {branches.isError || courses.isError ? (
              <div role="alert" className="mt-2 flex items-center gap-3 text-xs text-destructive">
                <p>Could not load the {branches.isError ? "branches" : "courses"} for the filter.</p>
                <Button variant="outline" size="xs" onClick={() => void (branches.isError ? branches.refetch() : courses.refetch())}>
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
                <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">Exam</TableHead>
                <TableHead className="text-muted-foreground">Kind</TableHead>
                <TableHead className="text-muted-foreground">When</TableHead>
                <TableHead className="text-muted-foreground">Courses</TableHead>
                <TableHead className="text-right text-muted-foreground">Marks</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="w-20 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody aria-busy={busy}>
              {!settled && !listError ? (
                <ExamTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((exam) => (
                  <TableRow key={exam.id}>
                    <TableCell className="py-3 pl-4 sm:pl-6">
                      <button type="button" onClick={() => setSelected(exam)} className="flex flex-col text-left focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                        <span className="font-medium text-card-foreground hover:underline">{exam.title}</span>
                        <span className="text-xs text-muted-foreground">{exam.lecturerName}</span>
                      </button>
                    </TableCell>
                    <TableCell>
                      <ExamModeBadge mode={exam.mode} />
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">{whenText(exam, timeZone, formatDisplayDate)}</TableCell>
                    <TableCell className="max-w-48 truncate text-sm text-muted-foreground" title={exam.courses.map((c) => c.name).join(", ")}>
                      {coursesText(exam.courses)}
                    </TableCell>
                    <TableCell className="text-right text-sm tabular-nums">
                      {exam.maxMarks ?? "–"}
                      {exam.mode === "online_mcq" ? <span className="block text-xs text-muted-foreground">{exam.questionCount} questions</span> : null}
                    </TableCell>
                    <TableCell>
                      <ExamStatusBadge status={exam.status} />
                    </TableCell>
                    <TableCell className="pr-4 text-right sm:pr-6">
                      <Button variant="ghost" size="sm" onClick={() => setSelected(exam)} aria-label={`View exam ${exam.title}`}>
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
                        {listError ? <TriangleAlertIcon className="size-5" aria-hidden="true" /> : <ClipboardListIcon className="size-5" aria-hidden="true" />}
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">
                          {listError ? "The exams could not be loaded" : activeTab === "all" ? "No exams" : `No ${statusLabels[activeTab].toLowerCase()} exams`}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {listError ? "Use Try again above once the problem is fixed." : anyFilter ? "Try a different search, kind, course or branch." : "Create an exam to get started."}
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
                "The exams could not be loaded"
              ) : range ? (
                <>
                  Showing <span className="tabular-nums">{range.from}–{range.to}</span> of <span className="tabular-nums">{range.total}</span> exams
                </>
              ) : (
                "No exams to show"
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
            A draft can be changed until it is published. A published exam cannot be edited or deleted; close it when it is over. You see the exams attached to
            courses of your branches, and the exams you own.
          </span>
        </div>
      </div>

      <ExamDetailSheet
        exam={selected}
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null)
        }}
        onEditQuestions={(detail) => act({ kind: "questions", detail })}
        onPublish={(exam) => act({ kind: "publish", exam })}
        onClose={(exam) => act({ kind: "close", exam })}
      />

      <ExamFormDialog
        open={action?.kind === "create"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
        onDone={setNotice}
      />
      <ExamQuestionsDialog
        detail={action?.kind === "questions" ? action.detail : null}
        open={action?.kind === "questions"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
        onDone={setNotice}
      />
      <PublishExamDialog
        exam={action?.kind === "publish" ? action.exam : null}
        open={action?.kind === "publish"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
        }}
        onDone={setNotice}
      />
      <CloseExamDialog
        exam={action?.kind === "close" ? action.exam : null}
        open={action?.kind === "close"}
        onOpenChange={(open) => {
          if (!open) setAction(null)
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

function TabButton({ id, controls, isActive, icon, label, count, onClick }: { id: string; controls: string; isActive: boolean; icon: ReactNode; label: string; count: number | null; onClick: () => void }) {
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
      <span className="rounded-full bg-muted px-1.5 text-xs text-muted-foreground tabular-nums">{count ?? "–"}</span>
    </button>
  )
}

function ExamTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6">
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-24" />
            </div>
          </TableCell>
          <TableCell><Skeleton className="h-5 w-24 rounded-full" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-32" /></TableCell>
          <TableCell><Skeleton className="h-3.5 w-28" /></TableCell>
          <TableCell><Skeleton className="ml-auto h-3.5 w-12" /></TableCell>
          <TableCell><Skeleton className="h-5 w-20 rounded-full" /></TableCell>
          <TableCell className="pr-4 sm:pr-6"><Skeleton className="ml-auto h-7 w-12 rounded-md" /></TableCell>
        </TableRow>
      ))}
    </>
  )
}
