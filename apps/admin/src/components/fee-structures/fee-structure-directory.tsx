"use client"

import { useEffect, useMemo, useRef, useState } from "react"

import { OrganizationDayGate } from "@/components/organization/organization-day-gate"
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu"
import { Input } from "@workspace/ui/components/input"
import { Label } from "@workspace/ui/components/label"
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
  CopyIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  InfoIcon,
  PackageIcon,
  PencilIcon,
  PlusIcon,
  ReceiptTextIcon,
  RefreshCwIcon,
  RepeatIcon,
  SearchIcon,
  WalletIcon,
  XIcon,
} from "lucide-react"

import {
  FeeBillingBadge,
  FeeStructureStatusBadge,
} from "@/components/fee-structures/fee-billing-badge"
import {
  AddRateDialog,
  EndRateDialog,
  PlanDialog,
} from "@/components/fee-structures/fee-rate-dialogs"
import { FeeStructureDetailSheet } from "@/components/fee-structures/fee-structure-detail-sheet"
import {
  FeeStructureFormDialog,
  type FeeCourseOption,
} from "@/components/fee-structures/fee-structure-form-dialog"
import { useCourses } from "@/hooks/courses/use-courses"
import {
  billingTypeLabels,
  billingTypeOptions,
  currentRate,
  formatAmount,
  frequencyLabels,
  overdueActionLabels,
  overdueFollowsOrganization,
  rateAppliesOn,
  statusLabels,
  structureStatus,
  type FeeStructureStatus,
} from "@/hooks/fee-structures/fee-view"
import type {
  FeeRateRow,
  FeeStructureEdit,
  FeeStructureInput,
  FeeStructureRow,
  InstallmentEdit,
  InstallmentInput,
  InstallmentOptionRow,
  RateInput,
} from "@/hooks/fee-structures/types"
import {
  useAddFeeRate,
  useEndFeeRate,
} from "@/hooks/fee-structures/use-fee-rates"
import { useCreateFeeStructure } from "@/hooks/fee-structures/use-create-fee-structure"
import { useFeeStructures } from "@/hooks/fee-structures/use-fee-structures"
import {
  useAddInstallmentOption,
  useUpdateInstallmentOption,
} from "@/hooks/fee-structures/use-installment-options"
import { useUpdateFeeStructure } from "@/hooks/fee-structures/use-update-fee-structure"
import { useIntakes } from "@/hooks/intakes/use-intakes"
import { formatDisplayDate } from "@/lib/students-data"

const allOption = (label: string) => ({ value: "all", label })

const statusFilterOptions = [
  allOption("All statuses"),
  ...(Object.keys(statusLabels) as FeeStructureStatus[]).map((value) => ({
    value,
    label: statusLabels[value],
  })),
]
const billingFilterOptions = [
  allOption("All billing types"),
  ...billingTypeOptions,
]

/** The fee directory. Everything on it that depends on the date waits for the organization's day (its time zone), so no filter or badge is built on a guess. */
export function FeeStructureDirectory() {
  return (
    <OrganizationDayGate>
      {(today) => <FeeStructureDirectoryBody today={today} />}
    </OrganizationDayGate>
  )
}

function FeeStructureDirectoryBody({ today }: { today: string }) {
  const structures = useFeeStructures()
  const courses = useCourses()
  const intakes = useIntakes()
  const createFee = useCreateFeeStructure()
  const updateFee = useUpdateFeeStructure()
  const addRate = useAddFeeRate()
  const endRate = useEndFeeRate()
  const addPlan = useAddInstallmentOption()
  const updatePlan = useUpdateInstallmentOption()

  const [search, setSearch] = useState("")
  const [branchFilter, setBranchFilter] = useState("all")
  const [courseFilter, setCourseFilter] = useState("all")
  const [billingFilter, setBillingFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState("all")
  const [effectiveOn, setEffectiveOn] = useState("")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  const [formOpen, setFormOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [rateFor, setRateFor] = useState<string | null>(null)
  const [endingRate, setEndingRate] = useState<{
    structureId: string
    rateId: string
  } | null>(null)
  const [planDialog, setPlanDialog] = useState<{
    structureId: string
    planId: string | null
  } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // Every plan switch that is on its way, by plan, from the click to the answer: two different plans can be switched at once, one plan only once.
  const [pendingPlans, setPendingPlans] = useState<ReadonlySet<string>>(
    new Set()
  )
  const pendingPlanRef = useRef(new Set<string>())

  const rows = structures.data ?? []
  // One date for the filters, the counts and the views: the organization's day, which moves on at its midnight even when nothing else changes.
  const selected = rows.find((row) => row.id === selectedId) ?? null
  const editing = rows.find((row) => row.id === editingId) ?? null
  const refreshing = structures.isFetching

  // A refresh can remove the row being edited. The form then closes (its draft would otherwise turn into a new fee), and the person is told.
  useEffect(() => {
    if (
      formOpen &&
      editingId &&
      !structures.isFetching &&
      !rows.some((r) => r.id === editingId)
    ) {
      setFormOpen(false)
      setEditingId(null)
      setNotice("The fee structure you were editing is no longer available.")
    }
    const dialog = planDialog
    if (
      dialog?.planId &&
      !structures.isFetching &&
      !rows
        .find((r) => r.id === dialog.structureId)
        ?.installmentOptions.some((p) => p.id === dialog.planId)
    ) {
      setPlanDialog(null)
      setNotice("The installment plan you were editing is no longer available.")
    }
  }, [rows, formOpen, editingId, planDialog, structures.isFetching])

  const branchOptions = useMemo(
    () => [
      allOption("All branches"),
      ...Array.from(
        new Map(rows.map((row) => [row.branch.id, row.branch.name])).entries()
      )
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    [rows]
  )
  const courseOptions = useMemo(
    () => [
      allOption("All courses"),
      ...Array.from(
        new Map(rows.map((row) => [row.course.id, row.course.name])).entries()
      )
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ],
    [rows]
  )

  // Draft or active courses take a new fee option.
  const formCourses: FeeCourseOption[] = useMemo(
    () =>
      (courses.data ?? [])
        .filter((c) => c.status === "draft" || c.status === "active")
        .map((c) => ({
          id: c.id,
          label: c.name,
          branchName: c.branch.name,
          grades: c.grades.map((g) => ({ id: g.id, name: g.name })),
          isProgram: c.kind === "program",
          intakes: (intakes.data ?? [])
            .filter((i) => i.program.id === c.id)
            .map((i) => ({ id: i.id, name: i.name })),
          defaultName:
            rows.find((r) => r.course.id === c.id && r.isDefault && r.isActive)
              ?.name ?? null,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [courses.data, intakes.data, rows]
  )

  const query = search.trim().toLowerCase()
  const hasActiveFilters =
    search.length > 0 ||
    branchFilter !== "all" ||
    courseFilter !== "all" ||
    billingFilter !== "all" ||
    statusFilter !== "all" ||
    effectiveOn !== ""

  const filtered = useMemo(() => {
    const day = today
    return rows.filter((structure) => {
      if (branchFilter !== "all" && structure.branch.id !== branchFilter) {
        return false
      }
      if (courseFilter !== "all" && structure.course.id !== courseFilter) {
        return false
      }
      if (billingFilter !== "all" && structure.billingType !== billingFilter) {
        return false
      }
      if (
        statusFilter !== "all" &&
        structureStatus(structure, day) !== statusFilter
      ) {
        return false
      }
      if (
        effectiveOn !== "" &&
        !structure.rates.some((rate) => rateAppliesOn(rate, effectiveOn))
      ) {
        return false
      }
      if (query.length === 0) return true

      return [
        structure.name,
        structure.course.name,
        structure.course.subjectName,
        structure.branch.name,
        structure.intake?.name ?? "",
        structure.course.grades.map((g) => g.name).join(" "),
      ].some((value) => value.toLowerCase().includes(query))
    })
  }, [
    rows,
    today,
    branchFilter,
    courseFilter,
    billingFilter,
    statusFilter,
    effectiveOn,
    query,
  ])

  const usage = useMemo(() => {
    const day = today
    return {
      total: rows.length,
      recurring: rows.filter((r) => r.billingType === "recurring").length,
      packages: rows.filter((r) => r.billingType === "one_time_package").length,
      active: rows.filter((r) => structureStatus(r, day) === "active").length,
      scheduled: rows.filter((r) => structureStatus(r, day) === "scheduled")
        .length,
      branches: new Set(rows.map((r) => r.branch.id)).size,
    }
  }, [rows, today])
  const rateAsOf = effectiveOn || today

  function errorText(error: unknown, fallback: string) {
    return error instanceof Error ? error.message : fallback
  }

  function clearFilters() {
    setSearch("")
    setBranchFilter("all")
    setCourseFilter("all")
    setBillingFilter("all")
    setStatusFilter("all")
    setEffectiveOn("")
  }

  function openDetail(structure: FeeStructureRow) {
    setSelectedId(structure.id)
    setDetailOpen(true)
  }

  function openCreate() {
    setEditingId(null)
    setFormOpen(true)
  }

  function openEdit(structure: FeeStructureRow) {
    setEditingId(structure.id)
    setFormOpen(true)
  }

  async function handleSave(input: FeeStructureInput | FeeStructureEdit) {
    // An edit whose structure is gone must never fall through to "create".
    if (editingId && !editing)
      throw new Error("This fee structure is no longer available.")
    if (editing) {
      const saved = await updateFee.mutateAsync({
        id: editing.id,
        ...(input as FeeStructureEdit),
      })
      setNotice(`“${saved.name}” updated.`)
    } else {
      const saved = await createFee.mutateAsync(input as FeeStructureInput)
      setNotice(`“${saved.name}” added to ${saved.course.name}.`)
    }
    setFormOpen(false)
  }

  async function handleAddRate(input: RateInput) {
    if (!rateFor) return
    const saved = await addRate.mutateAsync({
      feeStructureId: rateFor,
      ...input,
    })
    setNotice(`New rate added to “${saved.name}”.`)
    setRateFor(null)
  }

  async function handleEndRate(rateId: string, effectiveTo?: string) {
    const saved = await endRate.mutateAsync({ rateId, effectiveTo })
    setNotice(
      effectiveTo
        ? `Rate on “${saved.name}” ends on ${formatDisplayDate(effectiveTo)}.`
        : `Scheduled rate removed from “${saved.name}”.`
    )
    setEndingRate(null)
  }

  async function handleSavePlan(input: InstallmentInput | InstallmentEdit) {
    if (!planDialog) return
    const current = rows
      .find((r) => r.id === planDialog.structureId)
      ?.installmentOptions.find((p) => p.id === planDialog.planId)
    // An edit whose plan is gone must never fall through to "add".
    if (planDialog.planId && !current)
      throw new Error("This installment plan is no longer available.")
    const saved = current
      ? await updatePlan.mutateAsync({
          id: current.id,
          ...(input as InstallmentEdit),
        })
      : await addPlan.mutateAsync({
          feeStructureId: planDialog.structureId,
          ...(input as InstallmentInput),
        })
    setNotice(`Installment plans of “${saved.name}” saved.`)
    setPlanDialog(null)
  }

  async function togglePlan(plan: InstallmentOptionRow) {
    if (pendingPlanRef.current.has(plan.id)) return
    pendingPlanRef.current.add(plan.id)
    setPendingPlans(new Set(pendingPlanRef.current))
    try {
      await updatePlan.mutateAsync({ id: plan.id, isActive: !plan.isActive })
      setNotice(`“${plan.name}” switched ${plan.isActive ? "off" : "on"}.`)
    } catch (error) {
      setNotice(errorText(error, "Could not change the installment plan."))
    } finally {
      pendingPlanRef.current.delete(plan.id)
      setPendingPlans(new Set(pendingPlanRef.current))
    }
  }

  async function copyName(structure: FeeStructureRow) {
    try {
      await navigator.clipboard.writeText(structure.name)
      setNotice(`“${structure.name}” copied to the clipboard.`)
    } catch {
      setNotice(`Fee: ${structure.name}`)
    }
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">
              Fee Structures
            </h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              The fee options of your courses and classes, with their dated
              rates and installment plans. A fee belongs to a course or class
              and the default is attached to new enrolments automatically.
              Amounts change by adding a rate from a date, never by editing one.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={openCreate}>
              <PlusIcon data-icon="inline-start" />
              Add fee structure
            </Button>
          </div>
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

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SummaryCard
            icon={<ReceiptTextIcon aria-hidden="true" />}
            value={usage.total}
            label="Fee structures"
            hint={`${usage.branches} ${usage.branches === 1 ? "branch" : "branches"}`}
          />
          <SummaryCard
            icon={<RepeatIcon aria-hidden="true" />}
            value={usage.recurring}
            label="Recurring"
            hint="Monthly and per-term fees"
          />
          <SummaryCard
            icon={<PackageIcon aria-hidden="true" />}
            value={usage.packages}
            label="One-time packages"
            hint="May offer installments"
          />
          <SummaryCard
            icon={<BadgeCheckIcon aria-hidden="true" />}
            value={usage.active}
            label="Active now"
            hint={`${usage.scheduled} scheduled for later`}
          />
        </div>

        <Card className="gap-0 py-4">
          <div className="flex flex-col gap-3 px-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-col gap-0.5">
                <span className="text-sm font-medium">Filters</span>
                <span className="text-xs text-muted-foreground">
                  Filter by branch, course, billing type, status or effective
                  date.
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

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <SearchIcon
                  className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search by fee name, course, branch or subject"
                  aria-label="Search fee structures"
                  className="pl-8"
                />
              </div>
              <div className="flex items-center gap-2">
                <Label
                  htmlFor="fee-effective-on"
                  className="shrink-0 text-xs text-muted-foreground"
                >
                  Effective on
                </Label>
                <Input
                  id="fee-effective-on"
                  type="date"
                  value={effectiveOn}
                  onChange={(event) => setEffectiveOn(event.target.value)}
                  aria-label="Show fees with a rate effective on this date"
                  className="w-full sm:w-44"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <Select
                items={branchOptions}
                value={branchFilter}
                onValueChange={(value) => setBranchFilter(value ?? "all")}
              >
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

              <Select
                items={courseOptions}
                value={courseFilter}
                onValueChange={(value) => setCourseFilter(value ?? "all")}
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

              <Select
                items={billingFilterOptions}
                value={billingFilter}
                onValueChange={(value) => setBillingFilter(value ?? "all")}
              >
                <SelectTrigger
                  className="w-full"
                  aria-label="Filter by billing type"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {billingFilterOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select
                items={statusFilterOptions}
                value={statusFilter}
                onValueChange={(value) => setStatusFilter(value ?? "all")}
              >
                <SelectTrigger className="w-full" aria-label="Filter by status">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {statusFilterOptions.map((option) => (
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
              <CardTitle className="flex items-center gap-2">
                <WalletIcon
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                Course fees
              </CardTitle>
              <CardDescription>
                {filtered.length} of {rows.length}{" "}
                {rows.length === 1 ? "structure" : "structures"} match the
                current filters.
              </CardDescription>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void structures.refetch()}
              disabled={refreshing}
            >
              <RefreshCwIcon
                data-icon="inline-start"
                className={refreshing ? "animate-spin" : undefined}
              />
              {refreshing ? "Refreshing" : "Refresh"}
            </Button>
          </CardHeader>

          {structures.isPending ? (
            <FeeStructureSkeleton />
          ) : structures.isError ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <p className="text-sm font-medium">
                Could not load the fee structures
              </p>
              <p className="max-w-md text-sm text-muted-foreground">
                {errorText(structures.error, "Something went wrong.")}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void structures.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <ReceiptTextIcon className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">
                  {rows.length === 0
                    ? "No fee structures yet"
                    : "No fee structures match these filters"}
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                  {rows.length === 0
                    ? "A course with no fee option is free. Add one to start billing it."
                    : "Try a different branch, course, billing type or status, or add a fee structure to a course."}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {rows.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={clearFilters}
                    disabled={!hasActiveFilters}
                  >
                    Clear filters
                  </Button>
                ) : null}
                <Button size="sm" onClick={openCreate}>
                  <PlusIcon data-icon="inline-start" />
                  Add fee structure
                </Button>
              </div>
            </div>
          ) : (
            <FeeStructureTable
              structures={filtered}
              rateAsOf={rateAsOf}
              today={today}
              onView={openDetail}
              onEdit={openEdit}
              onCopy={copyName}
            />
          )}

          <div className="flex items-start gap-2 border-t px-4 py-3 text-xs text-muted-foreground sm:px-6">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Rates are dated and never overlap. Recurring fees bill monthly or
              per term; one-time packages may set an access duration and
              installment options. A course with no fee option is free.
            </span>
          </div>
        </Card>
      </div>

      <FeeStructureDetailSheet
        structure={selected}
        today={today}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        onEdit={(structure) => {
          setDetailOpen(false)
          openEdit(structure)
        }}
        onAddRate={(structure) => setRateFor(structure.id)}
        onEndRate={(structure, rate: FeeRateRow) =>
          setEndingRate({ structureId: structure.id, rateId: rate.id })
        }
        onAddPlan={(structure) =>
          setPlanDialog({ structureId: structure.id, planId: null })
        }
        onEditPlan={(structure, plan) =>
          setPlanDialog({ structureId: structure.id, planId: plan.id })
        }
        onTogglePlan={(plan) => void togglePlan(plan)}
        busyPlanIds={pendingPlans}
      />

      <FeeStructureFormDialog
        open={formOpen}
        today={today}
        onOpenChange={setFormOpen}
        structure={editing}
        courses={formCourses}
        coursesLoading={courses.isPending}
        coursesError={
          courses.isError ? errorText(courses.error, "Try again.") : null
        }
        onRetryCourses={() => void courses.refetch()}
        intakesStatus={
          intakes.isError && !intakes.data
            ? "failed"
            : intakes.isPending
              ? "loading"
              : "ready"
        }
        onRetryIntakes={() => void intakes.refetch()}
        onSave={handleSave}
      />

      <AddRateDialog
        open={rateFor !== null}
        onOpenChange={(next) => {
          if (!next) setRateFor(null)
        }}
        structure={rows.find((r) => r.id === rateFor) ?? null}
        onSave={handleAddRate}
      />

      <EndRateDialog
        open={endingRate !== null}
        onOpenChange={(next) => {
          if (!next) setEndingRate(null)
        }}
        structure={rows.find((r) => r.id === endingRate?.structureId) ?? null}
        rate={
          rows
            .find((r) => r.id === endingRate?.structureId)
            ?.rates.find((r) => r.id === endingRate?.rateId) ?? null
        }
        onSave={handleEndRate}
      />

      <PlanDialog
        open={planDialog !== null}
        onOpenChange={(next) => {
          if (!next) setPlanDialog(null)
        }}
        plan={
          rows
            .find((r) => r.id === planDialog?.structureId)
            ?.installmentOptions.find((p) => p.id === planDialog?.planId) ??
          null
        }
        onSave={handleSavePlan}
      />
    </main>
  )
}

function FeeStructureTable({
  structures,
  rateAsOf,
  today,
  onView,
  onEdit,
  onCopy,
}: {
  structures: FeeStructureRow[]
  rateAsOf: string
  today: string
  onView: (structure: FeeStructureRow) => void
  onEdit: (structure: FeeStructureRow) => void
  onCopy: (structure: FeeStructureRow) => void
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">
            Fee / course
          </TableHead>
          <TableHead className="text-muted-foreground">Billing</TableHead>
          <TableHead className="text-muted-foreground">Access</TableHead>
          <TableHead className="text-muted-foreground">Current rate</TableHead>
          <TableHead className="text-muted-foreground">Overdue</TableHead>
          <TableHead className="text-muted-foreground">Status</TableHead>
          <TableHead className="w-12 pr-4 text-right sm:pr-6">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {structures.map((structure) => {
          const rate = currentRate(structure, rateAsOf)
          const status = structureStatus(structure, today)

          return (
            <TableRow key={structure.id}>
              <TableCell className="py-3 pl-4 sm:pl-6">
                <button
                  type="button"
                  onClick={() => onView(structure)}
                  className="w-fit max-w-[260px] truncate text-left font-medium text-card-foreground hover:underline focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {structure.name}
                </button>
                <div className="max-w-[260px] truncate text-xs text-muted-foreground">
                  {structure.course.name} · {structure.branch.name}
                </div>
                <div className="text-xs text-muted-foreground">
                  {structure.course.subjectName}
                  {structure.course.grades.length > 0
                    ? ` · ${structure.course.grades.map((g) => g.name).join(", ")}`
                    : ""}
                  {structure.intake ? ` · ${structure.intake.name}` : ""}
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-1">
                  <FeeBillingBadge billingType={structure.billingType} />
                  <span className="text-xs text-muted-foreground">
                    {structure.frequency
                      ? frequencyLabels[structure.frequency]
                      : "No frequency"}
                  </span>
                </div>
              </TableCell>
              <TableCell className="text-muted-foreground">
                {structure.billingType === "one_time_package"
                  ? structure.accessDurationMonths === null
                    ? "Lifetime"
                    : `${structure.accessDurationMonths} months`
                  : "Per enrolment"}
              </TableCell>
              <TableCell>
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium tabular-nums">
                    {rate ? `LKR ${formatAmount(rate.amount)}` : "No rate"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {rate
                      ? `${rate.gradeName ?? "All grades"} · from ${formatDisplayDate(
                          rate.effectiveFrom
                        )}`
                      : "No effective rate"}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex max-w-[180px] flex-col gap-0.5">
                  <span className="text-sm">
                    {structure.overdueGraceDays === null
                      ? overdueFollowsOrganization
                      : `${structure.overdueGraceDays} days grace`}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {structure.overdueAction === null
                      ? ""
                      : overdueActionLabels[structure.overdueAction]}
                  </span>
                </div>
              </TableCell>
              <TableCell>
                <div className="flex flex-col items-start gap-1">
                  <FeeStructureStatusBadge status={status} />
                  {structure.isDefault ? (
                    <Badge variant="outline" className="rounded-full text-xs">
                      Default
                    </Badge>
                  ) : null}
                </div>
              </TableCell>
              <TableCell className="pr-4 text-right sm:pr-6">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Actions for ${structure.name}`}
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
                        {billingTypeLabels[structure.billingType]}
                      </DropdownMenuLabel>
                      <DropdownMenuItem onClick={() => onView(structure)}>
                        <EyeIcon aria-hidden="true" />
                        View details
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => onEdit(structure)}>
                        <PencilIcon aria-hidden="true" />
                        Edit structure
                      </DropdownMenuItem>
                      <DropdownMenuItem onClick={() => onCopy(structure)}>
                        <CopyIcon aria-hidden="true" />
                        Copy fee name
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled>
                        <ReceiptTextIcon aria-hidden="true" />
                        Invoices (Invoices page)
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function FeeStructureSkeleton() {
  return (
    <div className="flex flex-col">
      {Array.from({ length: 6 }).map((_, index) => (
        <div
          key={index}
          className="flex items-center gap-4 border-b px-4 py-3 last:border-0 sm:px-6"
        >
          <Skeleton className="h-3.5 w-48" />
          <Skeleton className="h-5 w-24 rounded-full" />
          <Skeleton className="h-3.5 w-16" />
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-5 w-20 rounded-full" />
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
