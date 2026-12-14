"use client"

import { useEffect, useState } from "react"
import type { ReactNode } from "react"

import { Avatar, AvatarFallback } from "@workspace/ui/components/avatar"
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
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  GraduationCapIcon,
  HeartHandshakeIcon,
  InfoIcon,
  Link2Icon,
  MapPinIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  UserRoundPlusIcon,
  XIcon,
} from "lucide-react"

import { RegisterStudentDialog } from "@/components/students/register-student-dialog"
import { StudentDetailSheet } from "@/components/students/student-detail-sheet"
import { StudentStatusBadge } from "@/components/students/student-status-badge"
import { useBranches } from "@/hooks/branches/use-branches"
import { useCourses } from "@/hooks/courses/use-courses"
import { useGradeLevels } from "@/hooks/grade-levels/use-grade-levels"
import { useOrganization } from "@/hooks/organization/use-organization"
import {
  ALL,
  branchOptions,
  clampPage,
  courseOptions,
  createdOn,
  failedOptionLists,
  gradeCell,
  gradeOptions,
  hasActiveFilters as filtersActive,
  optionFailureMessage,
  pageCount,
  shownRange,
  statusOptions,
  summaryCards,
  type SummaryCard as SummaryCardData,
} from "@/hooks/students/student-directory"
import { useStudentSummary } from "@/hooks/students/use-student-summary"
import { useStudents } from "@/hooks/students/use-students"
import { usePagination } from "@/hooks/use-pagination"
import { ApiError } from "@/lib/api-client"
import { formatDisplayDate, getInitials } from "@/lib/students-data"
import { FilterOption } from "../blocks/filter-select"

const cardIcons: Record<SummaryCardData["key"], ReactNode> = {
  active: <GraduationCapIcon aria-hidden="true" />,
  newThisMonth: <UserRoundPlusIcon aria-hidden="true" />,
  belowGuardianAge: <HeartHandshakeIcon aria-hidden="true" />,
  portalLinked: <Link2Icon aria-hidden="true" />,
}

/**
 * The student directory: counts, a search and four filters, a paged table and the student sheet, all from the server. The search and the filters run on
 * the server (a page of the browser's own rows could not be filtered correctly), and the counts cover every student the signed-in staff member may read.
 */
export function StudentDirectory() {
  const [input, setInput] = useState("")
  const [search, setSearch] = useState("")
  const [status, setStatus] = useState(ALL)
  const [branchId, setBranchId] = useState(ALL)
  const [gradeLevelId, setGradeLevelId] = useState(ALL)
  const [courseId, setCourseId] = useState(ALL)
  const [page, setPage] = useState(0)
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Wait for a pause in typing before asking the server, and go back to the first page for a new search.
  useEffect(() => {
    const t = window.setTimeout(() => {
      setSearch(input.trim())
      setPage(0)
    }, 300)
    return () => window.clearTimeout(t)
  }, [input])

  const query = useStudents({
    search,
    page,
    status,
    branchId,
    gradeLevelId,
    courseId,
  })
  const summary = useStudentSummary()
  const organization = useOrganization()
  const branches = useBranches()
  const grades = useGradeLevels()
  const courses = useCourses()

  const optionsFailed = failedOptionLists({ branches, grades, courses })
  const optionsError = optionFailureMessage(optionsFailed)
  /** Refetches only the filter lists that failed; lists that loaded are left alone. */
  function retryOptions() {
    if (branches.isError) void branches.refetch()
    if (grades.isError) void grades.refetch()
    if (courses.isError) void courses.refetch()
  }

  const rows = query.data?.students ?? null
  const total = query.data?.total ?? 0
  const totalPages = pageCount(total)
  const currentPage = Math.min(page, totalPages - 1) + 1

  // A page past the end (a filter narrowed the list, or students were removed) falls back to the last one.
  useEffect(() => {
    if (query.data && !query.isPlaceholderData && page > clampPage(page, total))
      setPage(clampPage(page, total))
  }, [query.data, query.isPlaceholderData, page, total])

  const { pages, showLeftEllipsis, showRightEllipsis } = usePagination({
    currentPage,
    totalPages,
    paginationItemsToDisplay: 5,
  })

  const anyFilter = filtersActive({
    search,
    status,
    branchId,
    gradeLevelId,
    courseId,
  })
  const listError = query.error
    ? query.error instanceof ApiError
      ? query.error.message
      : "Could not load the students."
    : null
  // Controls wait only while a request is in flight: after a failure they come back, so the person can go to another page or try again.
  const busy = query.isFetching && !query.isError
  const range = rows ? shownRange(currentPage - 1, rows.length, total) : null
  const timeZone = organization.data?.timezone ?? null

  function changeFilter(set: (v: string) => void) {
    return (value: string | null) => {
      set(value ?? ALL)
      setPage(0)
    }
  }

  function clearFilters() {
    setInput("")
    setSearch("")
    setStatus(ALL)
    setBranchId(ALL)
    setGradeLevelId(ALL)
    setCourseId(ALL)
    setPage(0)
  }

  function openStudent(id: string) {
    setNote(null)
    setOpenId(id)
  }

  async function copyStudentNumber(studentNo: string) {
    try {
      await navigator.clipboard.writeText(studentNo)
      setNotice(`${studentNo} copied to the clipboard.`)
    } catch {
      setNotice(`Student number: ${studentNo}`)
    }
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Students</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Students in the branches you can read, with grade, parents and
              enrolment context.
            </p>
          </div>
          <Button onClick={() => setAdding(true)}>
            <PlusIcon data-icon="inline-start" />
            Add student
          </Button>
        </div>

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

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>Student directory</CardTitle>
              <CardDescription>
                Search by student number, name, phone, email or a parent&apos;s
                phone.{" "}
                {query.data
                  ? `${total} ${total === 1 ? "student matches" : "students match"} the current filters.`
                  : null}
              </CardDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                void query.refetch()
                void summary.refetch()
                retryOptions()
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
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(0,1fr))_auto]">
              <div className="relative">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  placeholder="Search students"
                  aria-label="Search students"
                  className="pl-8"
                />
              </div>

              <FilterSelect
                label="Filter by branch"
                options={branchOptions(branches.data)}
                value={branchId}
                onChange={changeFilter(setBranchId)}
              />
              <FilterSelect
                label="Filter by status"
                options={statusOptions}
                value={status}
                onChange={changeFilter(setStatus)}
              />
              <FilterSelect
                label="Filter by grade"
                options={gradeOptions(grades.data)}
                value={gradeLevelId}
                onChange={changeFilter(setGradeLevelId)}
              />
              <FilterSelect
                label="Filter by course"
                options={courseOptions(courses.data)}
                value={courseId}
                onChange={changeFilter(setCourseId)}
              />

              <Button
                variant="outline"
                onClick={clearFilters}
                disabled={!anyFilter && input.length === 0}
                className="justify-self-start"
              >
                Reset
              </Button>
            </div>
          </div>

          {optionsError ? (
            <div
              role="alert"
              className="flex items-center gap-3 border-b px-4 py-3 text-sm text-destructive sm:px-6"
            >
              <p>{optionsError}</p>
              <Button variant="outline" size="sm" onClick={retryOptions}>
                Try again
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
                  Grade today
                </TableHead>
                <TableHead className="text-muted-foreground">
                  Primary branch
                </TableHead>
                <TableHead className="text-muted-foreground">
                  Active enrolments
                </TableHead>
                <TableHead className="text-muted-foreground">Contact</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Created</TableHead>
                <TableHead className="w-12 pr-4 text-right sm:pr-6">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              aria-busy={busy}
              className={query.isPlaceholderData ? "opacity-60" : undefined}
            >
              {query.isPending ? (
                <StudentTableSkeleton />
              ) : rows && rows.length > 0 ? (
                rows.map((student) => {
                  const grade = gradeCell(student)
                  const created = createdOn(student.createdAt, timeZone)

                  return (
                    <TableRow key={student.id}>
                      <TableCell className="py-3 pl-4 sm:pl-6">
                        <div className="flex items-center gap-3">
                          <Avatar className="size-9">
                            <AvatarFallback className="text-xs">
                              {getInitials(student.fullName)}
                            </AvatarFallback>
                          </Avatar>
                          <div className="flex min-w-0 flex-col">
                            <button
                              type="button"
                              onClick={() => openStudent(student.id)}
                              className="w-fit text-left font-medium text-card-foreground hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            >
                              {student.fullName}
                            </button>
                            <span className="text-xs text-muted-foreground">
                              {student.studentNo}
                            </span>
                          </div>
                        </div>
                      </TableCell>

                      <TableCell>
                        <div className="flex flex-col">
                          <span>{grade.primary}</span>
                          {grade.secondary ? (
                            <span className="text-xs text-muted-foreground">
                              {grade.secondary}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>

                      <TableCell>
                        {student.primaryBranch ? (
                          <div className="flex items-center gap-1.5">
                            <MapPinIcon
                              className="size-3.5 text-muted-foreground"
                              aria-hidden="true"
                            />
                            <span>{student.primaryBranch}</span>
                          </div>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </TableCell>

                      <TableCell>
                        <span className="tabular-nums">
                          {student.activeEnrolments}
                        </span>{" "}
                        <span className="text-muted-foreground">active</span>
                      </TableCell>

                      <TableCell>
                        <div className="flex max-w-55 flex-col">
                          <span>
                            {student.contactPhone ?? "No phone recorded"}
                          </span>
                          <span className="truncate text-xs text-muted-foreground">
                            {student.contactEmail ?? "No email recorded"}
                          </span>
                        </div>
                      </TableCell>

                      <TableCell>
                        <StudentStatusBadge status={student.status} />
                      </TableCell>

                      <TableCell className="text-muted-foreground">
                        {created ? formatDisplayDate(created) : "—"}
                      </TableCell>

                      <TableCell className="pr-4 text-right sm:pr-6">
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Actions for ${student.fullName}`}
                              />
                            }
                          >
                            <EllipsisVerticalIcon
                              className="size-4"
                              aria-hidden="true"
                            />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-56">
                            <DropdownMenuGroup>
                              <DropdownMenuLabel>
                                {student.studentNo}
                              </DropdownMenuLabel>
                              <DropdownMenuItem
                                onClick={() => openStudent(student.id)}
                              >
                                <EyeIcon aria-hidden="true" />
                                View profile
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={() =>
                                  void copyStudentNumber(student.studentNo)
                                }
                              >
                                <CopyIcon aria-hidden="true" />
                                Copy student number
                              </DropdownMenuItem>
                            </DropdownMenuGroup>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  )
                })
              ) : (
                <TableRow>
                  <TableCell colSpan={8} className="h-64 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                        <GraduationCapIcon
                          className="size-5"
                          aria-hidden="true"
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <p className="text-sm font-medium">
                          {listError
                            ? "The students could not be loaded"
                            : anyFilter
                              ? "No students match these filters"
                              : "No students yet"}
                        </p>
                        <p className="text-sm text-muted-foreground">
                          {listError
                            ? "Use Try again above once the problem is fixed."
                            : anyFilter
                              ? "Try a different search term, branch, status, grade or course."
                              : "Add the first student to start the directory."}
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
                  students
                </>
              ) : (
                "No students to show"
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
            Dates follow the organization&apos;s time zone
            {timeZone ? ` (${timeZone})` : ""}. Grade is read from the dated
            grade history for today, not stored on the student profile.
            Enrolment counts cover the branches you can read.
          </span>
        </div>
      </div>

      <StudentDetailSheet
        studentId={openId}
        note={note}
        onClose={() => {
          setOpenId(null)
          setNote(null)
        }}
      />

      <RegisterStudentDialog
        open={adding}
        onOpenChange={setAdding}
        onCreated={(id, n) => {
          setAdding(false)
          setNote(n)
          setOpenId(id)
        }}
      />
    </main>
  )
}

function FilterSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: FilterOption[]
  value: string
  onChange: (value: string | null) => void
}) {
  return (
    <Select items={options} value={value} onValueChange={onChange}>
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

function SummaryCard({
  icon,
  value,
  label,
  hint,
}: {
  icon: ReactNode
  /** Null until the counts are known. */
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
          <span className="text-2xl font-semibold tabular-nums">{value}</span>
        )}
      </CardHeader>
      <div className="flex flex-col gap-0.5 px-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  )
}

function StudentTableSkeleton() {
  return (
    <>
      {Array.from({ length: 6 }).map((_, index) => (
        <TableRow key={index}>
          <TableCell className="py-3 pl-4 sm:pl-6">
            <div className="flex items-center gap-3">
              <Skeleton className="size-9 rounded-full" />
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-3.5 w-32" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-16" />
              <Skeleton className="h-3 w-20" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-10" />
          </TableCell>
          <TableCell>
            <div className="flex flex-col gap-1.5">
              <Skeleton className="h-3.5 w-28" />
              <Skeleton className="h-3 w-36" />
            </div>
          </TableCell>
          <TableCell>
            <Skeleton className="h-5 w-20 rounded-full" />
          </TableCell>
          <TableCell>
            <Skeleton className="h-3.5 w-20" />
          </TableCell>
          <TableCell className="pr-4 sm:pr-6">
            <Skeleton className="ml-auto size-7 rounded-md" />
          </TableCell>
        </TableRow>
      ))}
    </>
  )
}
