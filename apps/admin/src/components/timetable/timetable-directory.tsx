"use client"

import { useMemo, useState } from "react"
import type { ReactNode } from "react"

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
  BookOpenIcon,
  Building2Icon,
  CalendarClockIcon,
  CalendarDaysIcon,
  ClockIcon,
  CopyIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  InfoIcon,
  LayoutGridIcon,
  ListIcon,
  MapPinIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"

import { SessionStatusBadge } from "@/components/timetable/session-status-badge"
import { SlotDetailSheet } from "@/components/timetable/slot-detail-sheet"
import { SlotFormDialog } from "@/components/timetable/slot-form-dialog"
import { useCourses } from "@/hooks/courses/use-courses"
import { useIntakes } from "@/hooks/intakes/use-intakes"
import {
  filterOptions,
  filterSessions,
  filterSlots,
  hasFilters,
  NO_FILTERS,
  sessionLinkLabel,
  usage as slotUsage,
  WEEKDAYS,
  weekdayName,
  type SlotFilters,
} from "@/hooks/timetable/slot-view"
import type { SessionRow, SlotRow } from "@/hooks/timetable/types"
import {
  useScheduleSessions,
  useScheduleSlots,
} from "@/hooks/timetable/use-schedule-slots"
import {
  deliveryModeLabels,
  formatTimeValue,
  courseKindLabels,
} from "@/lib/courses-data"
import { formatDisplayDate } from "@/lib/students-data"

type TimetableView = "week" | "list"
type SessionTab = "upcoming" | "past"

const deliveryOptions = [
  { value: "all", label: "All delivery modes" },
  ...Object.entries(deliveryModeLabels).map(([value, label]) => ({
    value,
    label,
  })),
]

export function TimetableDirectory() {
  const [view, setView] = useState<TimetableView>("week")
  const [sessionTab, setSessionTab] = useState<SessionTab>("upcoming")
  const [filters, setFilters] = useState<SlotFilters>(NO_FILTERS)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editingSlot, setEditingSlot] = useState<SlotRow | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const slotsQuery = useScheduleSlots()
  const upcomingQuery = useScheduleSessions("upcoming")
  const sessionsQuery = useScheduleSessions(sessionTab)
  const coursesQuery = useCourses()
  const intakesQuery = useIntakes()

  const slots = useMemo(() => slotsQuery.data ?? [], [slotsQuery.data])
  const selectedSlot = slots.find((slot) => slot.id === selectedId) ?? null
  const hasActiveFilters = hasFilters(filters)
  const options = useMemo(() => filterOptions(slots), [slots])
  const filteredSlots = useMemo(
    () => filterSlots(slots, filters),
    [slots, filters]
  )
  const sessionsForTab = useMemo(
    () => filterSessions(sessionsQuery.data ?? [], slots, filters),
    [sessionsQuery.data, slots, filters]
  )
  const usage = slotUsage(slots)
  const isRefreshing = slotsQuery.isFetching || sessionsQuery.isFetching
  const schedulable = useMemo(
    () =>
      (coursesQuery.data ?? []).filter(
        (course) =>
          course.learningMode === "scheduled" &&
          (course.status === "draft" || course.status === "active")
      ),
    [coursesQuery.data]
  )

  function setFilter<K extends keyof SlotFilters>(key: K, value: string) {
    setFilters((previous) => ({ ...previous, [key]: value }))
  }

  function refresh() {
    void slotsQuery.refetch()
    void upcomingQuery.refetch()
    void sessionsQuery.refetch()
  }

  function clearFilters() {
    setFilters(NO_FILTERS)
  }

  function openSlot(slot: SlotRow) {
    setSelectedId(slot.id)
    setDetailOpen(true)
  }

  function openCreate() {
    setEditingSlot(null)
    setFormOpen(true)
  }

  function openEdit(slot: SlotRow) {
    setDetailOpen(false)
    setEditingSlot(slot)
    setFormOpen(true)
  }

  async function copyCourseName(course: SlotRow["course"]) {
    try {
      await navigator.clipboard.writeText(course.name)
      setNotice(`${course.name} copied to the clipboard.`)
    } catch {
      setNotice(`Course: ${course.name}`)
    }
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Timetable</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              The weekly class schedule: when each class normally meets, in
              which room and with which teacher. Weekly slots are templates; the
              dated sessions below come from attendance and are read only here.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={openCreate} disabled={schedulable.length === 0}>
              <PlusIcon data-icon="inline-start" />
              Add slot
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard
            icon={<CalendarClockIcon aria-hidden="true" />}
            value={usage.slots}
            label="Weekly slots"
            hint="Recurring templates"
          />
          <SummaryCard
            icon={<BookOpenIcon aria-hidden="true" />}
            value={usage.courses}
            label="Scheduled courses"
            hint="Classes and programs with slots"
          />
          <SummaryCard
            icon={<Building2Icon aria-hidden="true" />}
            value={usage.branches}
            label="Branches"
            hint="Branches with scheduled classes"
          />
          <SummaryCard
            icon={<CalendarDaysIcon aria-hidden="true" />}
            value={upcomingQuery.data?.length ?? 0}
            label="Upcoming sessions"
            hint="From today, 200 at a time"
          />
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
              aria-label="Dismiss notice"
            >
              <XIcon />
            </Button>
          </div>
        ) : null}

        <Card className="gap-0 py-4">
          <div className="flex flex-col gap-3 px-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">Filters</span>
                <span className="text-xs text-muted-foreground">
                  Apply to both the weekly schedule and the session list.
                </span>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={clearFilters}
                disabled={!hasActiveFilters}
              >
                Reset
              </Button>
            </div>

            <div className="relative">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={filters.query}
                onChange={(event) => setFilter("query", event.target.value)}
                placeholder="Search by course, subject, teacher, grade or room"
                aria-label="Search the timetable"
                className="pl-8"
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              <Select
                items={options.branch}
                value={filters.branch}
                onValueChange={(value) => setFilter("branch", value ?? "all")}
              >
                <SelectTrigger className="w-full" aria-label="Filter by branch">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.branch.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={options.course}
                value={filters.course}
                onValueChange={(value) => setFilter("course", value ?? "all")}
              >
                <SelectTrigger className="w-full" aria-label="Filter by course">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.course.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={options.grade}
                value={filters.grade}
                onValueChange={(value) => setFilter("grade", value ?? "all")}
              >
                <SelectTrigger className="w-full" aria-label="Filter by grade">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.grade.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={options.teacher}
                value={filters.teacher}
                onValueChange={(value) => setFilter("teacher", value ?? "all")}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="Filter by teacher"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.teacher.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={deliveryOptions}
                value={filters.delivery}
                onValueChange={(value) => setFilter("delivery", value ?? "all")}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="Filter by delivery mode"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {deliveryOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>Weekly schedule</CardTitle>
              <CardDescription>
                {filteredSlots.length}{" "}
                {filteredSlots.length === 1 ? "slot" : "slots"} match the
                current filters, ordered by day and start time.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div
                role="tablist"
                aria-label="Timetable view"
                className="inline-flex items-center gap-1 rounded-lg border bg-muted/40 p-1"
              >
                <Button
                  role="tab"
                  aria-selected={view === "week"}
                  variant={view === "week" ? "outline" : "ghost"}
                  size="sm"
                  onClick={() => setView("week")}
                >
                  <LayoutGridIcon data-icon="inline-start" />
                  Week
                </Button>
                <Button
                  role="tab"
                  aria-selected={view === "list"}
                  variant={view === "list" ? "outline" : "ghost"}
                  size="sm"
                  onClick={() => setView("list")}
                >
                  <ListIcon data-icon="inline-start" />
                  List
                </Button>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={refresh}
                disabled={isRefreshing}
              >
                <RefreshCwIcon
                  data-icon="inline-start"
                  className={isRefreshing ? "animate-spin" : undefined}
                />
                {isRefreshing ? "Refreshing" : "Refresh"}
              </Button>
            </div>
          </CardHeader>

          {slotsQuery.isError && slotsQuery.data ? (
            <RefreshNotice
              what="the weekly schedule"
              onRetry={() => void slotsQuery.refetch()}
            />
          ) : null}
          {slotsQuery.isLoading ? (
            <TimetableSkeleton view={view} />
          ) : slotsQuery.isError && !slotsQuery.data ? (
            <LoadError
              what="the weekly schedule"
              onRetry={() => void slotsQuery.refetch()}
            />
          ) : filteredSlots.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <CalendarClockIcon className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">
                  {slots.length === 0
                    ? "No weekly slots yet"
                    : "No weekly slots match these filters"}
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                  {slots.length === 0
                    ? "Add a slot to a class or program. Self-paced programs have no weekly schedule."
                    : "Try a different branch, course, grade, teacher or delivery filter."}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={clearFilters}
                disabled={!hasActiveFilters}
              >
                Clear filters
              </Button>
            </div>
          ) : view === "week" ? (
            <WeekGrid slots={filteredSlots} onOpen={openSlot} />
          ) : (
            <SlotListTable
              slots={filteredSlots}
              onOpen={openSlot}
              onEdit={openEdit}
              onCopy={copyCourseName}
            />
          )}
        </Card>

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle>Class sessions</CardTitle>
              <CardDescription>
                Dated sessions with topic, mode and link status. Filters above
                also apply here.
              </CardDescription>
            </div>
            <div
              role="tablist"
              aria-label="Session period"
              className="inline-flex items-center gap-1 rounded-lg border bg-muted/40 p-1"
            >
              <Button
                role="tab"
                aria-selected={sessionTab === "upcoming"}
                variant={sessionTab === "upcoming" ? "outline" : "ghost"}
                size="sm"
                onClick={() => setSessionTab("upcoming")}
              >
                Upcoming
              </Button>
              <Button
                role="tab"
                aria-selected={sessionTab === "past"}
                variant={sessionTab === "past" ? "outline" : "ghost"}
                size="sm"
                onClick={() => setSessionTab("past")}
              >
                Past
              </Button>
            </div>
          </CardHeader>

          {sessionsQuery.isError && sessionsQuery.data ? (
            <RefreshNotice
              what="the sessions"
              onRetry={() => void sessionsQuery.refetch()}
            />
          ) : null}
          {sessionsQuery.isLoading ? (
            <SessionSkeleton />
          ) : sessionsQuery.isError && !sessionsQuery.data ? (
            <LoadError
              what="the sessions"
              onRetry={() => void sessionsQuery.refetch()}
            />
          ) : sessionsForTab.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <CalendarDaysIcon className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">
                  {sessionTab === "upcoming"
                    ? "No upcoming sessions"
                    : "No past sessions"}
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                  Sessions are made in attendance. Weekly slots are recurring
                  templates, not attendance events.
                </p>
              </div>
            </div>
          ) : (
            <SessionTable
              sessions={sessionsForTab}
              onView={(session) =>
                setNotice(
                  `${session.courseName} on ${formatDisplayDate(session.sessionDate)} is managed on the Attendance page; it is read only here.`
                )
              }
            />
          )}

          {sessionsQuery.hasNextPage ? (
            <div className="flex justify-center border-t px-4 py-3">
              <Button
                variant="outline"
                size="sm"
                disabled={sessionsQuery.isFetchingNextPage}
                onClick={() => void sessionsQuery.fetchNextPage()}
              >
                {sessionsQuery.isFetchingNextPage
                  ? "Loading…"
                  : "Show more sessions"}
              </Button>
            </div>
          ) : null}

          <div className="flex items-start gap-2 border-t px-4 py-3 text-xs text-muted-foreground sm:px-6">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Weekly slots show when a class normally meets; sessions are the
              actual dated occurrences, made and marked in attendance. Sessions
              load 200 at a time.
            </span>
          </div>
        </Card>
      </div>

      <SlotDetailSheet
        slot={selectedSlot}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onEdit={openEdit}
        onDeleted={(message) => {
          setDetailOpen(false)
          setSelectedId(null)
          setNotice(message)
        }}
      />

      <SlotFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        slot={editingSlot}
        courses={schedulable}
        intakes={intakesQuery.data ?? []}
        onSaved={(message) => setNotice(message)}
      />
    </main>
  )
}

function WeekGrid({
  slots,
  onOpen,
}: {
  slots: SlotRow[]
  onOpen: (slot: SlotRow) => void
}) {
  return (
    <div className="overflow-x-auto p-4 sm:p-6">
      <div className="grid min-w-[1000px] grid-cols-7 gap-2">
        {WEEKDAYS.map((day) => {
          const daySlots = slots.filter((slot) => slot.weekday === day.value)

          return (
            <div key={day.value} className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/40 px-2 py-1.5">
                <span className="text-xs font-semibold">{day.label}</span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {daySlots.length}
                </span>
              </div>
              <div className="flex flex-col gap-2">
                {daySlots.length > 0 ? (
                  daySlots.map((slot) => (
                    <SlotCard key={slot.id} slot={slot} onOpen={onOpen} />
                  ))
                ) : (
                  <div className="flex min-h-20 items-center justify-center rounded-md border border-dashed px-2 py-6 text-center text-xs text-muted-foreground">
                    No slots
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function SlotCard({
  slot,
  onOpen,
}: {
  slot: SlotRow
  onOpen: (slot: SlotRow) => void
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(slot)}
      className="flex flex-col gap-1.5 rounded-md border bg-card p-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground tabular-nums">
        <ClockIcon className="size-3.5" aria-hidden="true" />
        {formatTimeValue(slot.startsAt)} – {formatTimeValue(slot.endsAt)}
      </span>
      <span className="line-clamp-2 text-sm font-medium">
        {slot.course.name}
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {courseKindLabels[slot.course.kind]} · {slot.course.subjectName}
        {slot.course.lecturers.length > 0
          ? ` · ${slot.course.lecturers[0]!.fullName}`
          : ""}
      </span>
      <span className="flex items-center gap-1 truncate text-xs text-muted-foreground">
        <MapPinIcon className="size-3.5 shrink-0" aria-hidden="true" />
        {slot.branch.name}
        {slot.room ? ` · ${slot.room}` : ""}
      </span>
      <Badge variant="outline" className="w-fit rounded-full text-xs">
        {deliveryModeLabels[slot.course.deliveryMode]}
      </Badge>
    </button>
  )
}

function SlotListTable({
  slots,
  onOpen,
  onEdit,
  onCopy,
}: {
  slots: SlotRow[]
  onOpen: (slot: SlotRow) => void
  onEdit: (slot: SlotRow) => void
  onCopy: (course: SlotRow["course"]) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">
            Day
          </TableHead>
          <TableHead className="text-muted-foreground">Time</TableHead>
          <TableHead className="text-muted-foreground">Course</TableHead>
          <TableHead className="text-muted-foreground">Subject</TableHead>
          <TableHead className="text-muted-foreground">Teacher</TableHead>
          <TableHead className="text-muted-foreground">Branch</TableHead>
          <TableHead className="text-muted-foreground">Room</TableHead>
          <TableHead className="text-muted-foreground">Delivery</TableHead>
          <TableHead className="w-12 pr-4 text-right sm:pr-6">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {slots.map((slot) => (
          <TableRow key={slot.id}>
            <TableCell className="py-3 pl-4 font-medium sm:pl-6">
              {weekdayName(slot.weekday)}
            </TableCell>
            <TableCell className="text-muted-foreground tabular-nums">
              {formatTimeValue(slot.startsAt)} – {formatTimeValue(slot.endsAt)}
            </TableCell>
            <TableCell>
              <button
                type="button"
                onClick={() => onOpen(slot)}
                className="w-fit max-w-[220px] truncate text-left font-medium text-card-foreground hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {slot.course.name}
              </button>
              <div className="text-xs text-muted-foreground">
                {courseKindLabels[slot.course.kind]}
                {slot.course.grades.length > 0
                  ? ` · ${slot.course.grades.map((g) => g.name).join(", ")}`
                  : ""}
                {slot.intake ? ` · ${slot.intake.name}` : ""}
              </div>
            </TableCell>
            <TableCell>{slot.course.subjectName}</TableCell>
            <TableCell>
              {slot.course.lecturers.length > 0
                ? slot.course.lecturers.map((l) => l.fullName).join(", ")
                : "—"}
            </TableCell>
            <TableCell>{slot.branch.name}</TableCell>
            <TableCell className="text-muted-foreground">
              {slot.room ?? "—"}
            </TableCell>
            <TableCell>
              <Badge variant="outline" className="rounded-full">
                {deliveryModeLabels[slot.course.deliveryMode]}
              </Badge>
            </TableCell>
            <TableCell className="pr-4 text-right sm:pr-6">
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Actions for ${slot.course.name} on ${weekdayName(slot.weekday)}`}
                    />
                  }
                >
                  <EllipsisVerticalIcon className="size-4" aria-hidden="true" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>
                      {weekdayName(slot.weekday)} ·{" "}
                      {formatTimeValue(slot.startsAt)}
                    </DropdownMenuLabel>
                    <DropdownMenuItem onClick={() => onOpen(slot)}>
                      <EyeIcon aria-hidden="true" />
                      View slot details
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onEdit(slot)}>
                      <PencilIcon aria-hidden="true" />
                      Edit slot
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => onCopy(slot.course)}>
                      <CopyIcon aria-hidden="true" />
                      Copy course name
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function SessionTable({
  sessions,
  onView,
}: {
  sessions: SessionRow[]
  onView: (session: SessionRow) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">
            Date
          </TableHead>
          <TableHead className="text-muted-foreground">Time</TableHead>
          <TableHead className="text-muted-foreground">Course</TableHead>
          <TableHead className="text-muted-foreground">Topic</TableHead>
          <TableHead className="text-muted-foreground">Mode and link</TableHead>
          <TableHead className="text-muted-foreground">Status</TableHead>
          <TableHead className="w-12 pr-4 text-right sm:pr-6">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sessions.map((session) => (
          <TableRow key={session.id}>
            <TableCell className="py-3 pl-4 font-medium sm:pl-6">
              {formatDisplayDate(session.sessionDate)}
            </TableCell>
            <TableCell className="text-muted-foreground tabular-nums">
              {formatTimeValue(session.startsAt)} –{" "}
              {formatTimeValue(session.endsAt)}
            </TableCell>
            <TableCell>
              <div className="max-w-[220px] truncate">{session.courseName}</div>
              <div className="text-xs text-muted-foreground">
                {session.branchName}
              </div>
            </TableCell>
            <TableCell>
              <div
                className="max-w-[260px] truncate"
                title={session.topic ?? undefined}
              >
                {session.topic ?? "—"}
              </div>
            </TableCell>
            <TableCell className="text-xs text-muted-foreground">
              {sessionLinkLabel(
                session,
                deliveryModeLabels[session.deliveryMode]
              )}
            </TableCell>
            <TableCell>
              <SessionStatusBadge status={session.status} />
            </TableCell>
            <TableCell className="pr-4 text-right sm:pr-6">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => onView(session)}
                aria-label={`View session on ${formatDisplayDate(
                  session.sessionDate
                )}`}
              >
                <EyeIcon className="size-4" aria-hidden="true" />
              </Button>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

function LoadError({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center gap-3 px-4 py-16 text-center"
    >
      <p className="text-sm font-medium">Could not load {what}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

function TimetableSkeleton({ view }: { view: TimetableView }) {
  if (view === "week") {
    return (
      <div className="overflow-x-auto p-4 sm:p-6">
        <div className="grid min-w-[1000px] grid-cols-7 gap-2">
          {WEEKDAYS.map((day) => (
            <div key={day.value} className="flex flex-col gap-2">
              <Skeleton className="h-7 w-full rounded-md" />
              <Skeleton className="h-24 w-full rounded-md" />
              <Skeleton className="h-24 w-full rounded-md" />
            </div>
          ))}
        </div>
      </div>
    )
  }

  return <SlotListSkeleton />
}

function SlotListSkeleton() {
  return (
    <div className="flex flex-col">
      {Array.from({ length: 5 }).map((_, index) => (
        <div
          key={index}
          className="flex items-center gap-4 border-b px-4 py-3 last:border-0 sm:px-6"
        >
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-3.5 flex-1" />
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-5 w-20 rounded-full" />
        </div>
      ))}
    </div>
  )
}

function SessionSkeleton() {
  return (
    <div className="flex flex-col">
      {Array.from({ length: 5 }).map((_, index) => (
        <div
          key={index}
          className="flex items-center gap-4 border-b px-4 py-3 last:border-0 sm:px-6"
        >
          <Skeleton className="h-3.5 w-20" />
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-3.5 flex-1" />
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>
      ))}
    </div>
  )
}

function SummaryCard({
  icon,
  value,
  label,
  hint,
}: {
  icon: ReactNode
  value: number
  label: string
  hint: string
}) {
  return (
    <Card size="sm" className="gap-1.5">
      <CardHeader className="flex flex-row items-center gap-2">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary [&>svg]:size-4">
          {icon}
        </div>
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
      </CardHeader>
      <div className="flex flex-col gap-0.5 px-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  )
}

/** A refresh failed while earlier results are on screen: they stay, and this says so. */
function RefreshNotice({
  what,
  onRetry,
}: {
  what: string
  onRetry: () => void
}) {
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 border-b px-4 py-2 text-sm text-destructive sm:px-6"
    >
      <p>Could not refresh {what}. What is shown may be out of date.</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}
