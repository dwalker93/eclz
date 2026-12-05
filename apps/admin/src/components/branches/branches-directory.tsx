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
  Building2Icon,
  BookOpenIcon,
  EllipsisVerticalIcon,
  InfoIcon,
  LandmarkIcon,
  MapPinIcon,
  PencilIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  StarIcon,
  XIcon,
} from "lucide-react"

import {
  BranchFormDialog,
  type BranchDraft,
} from "@/components/branches/branch-form-dialog"
import { RefreshFailedNotice } from "@/components/refresh-failed-notice"
import { useBranches } from "@/hooks/branches/use-branches"
import { useCreateBranch } from "@/hooks/branches/use-create-branch"
import { useSetDefaultBranch } from "@/hooks/branches/use-set-default-branch"
import { useUpdateBranch } from "@/hooks/branches/use-update-branch"
import type { BranchRow } from "@/hooks/branches/types"

function formatCreated(iso: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Colombo",
  }).format(new Date(iso))
}

export function BranchesDirectory() {
  const branchesQuery = useBranches()
  const branches = useMemo(
    () => branchesQuery.data ?? [],
    [branchesQuery.data]
  )
  const createBranch = useCreateBranch()
  const updateBranch = useUpdateBranch()
  const setDefaultBranch = useSetDefaultBranch()
  const [search, setSearch] = useState("")
  const [notice, setNotice] = useState<string | null>(null)

  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [isCreating, setIsCreating] = useState(false)

  const query = search.trim().toLowerCase()
  const filtered = useMemo(() => {
    if (query.length === 0) return branches

    return branches.filter((branch) =>
      [branch.name, branch.address ?? "", branch.phone ?? ""].some((value) =>
        value.toLowerCase().includes(query)
      )
    )
  }, [branches, query])

  const summary = useMemo(
    () => ({
      total: branches.length,
      defaultName:
        branches.find((branch) => branch.isDefault)?.name ?? "Not set",
      coursePlacements: branches.reduce(
        (total, branch) => total + branch.courseCount,
        0
      ),
      bankAccounts: branches.reduce(
        (total, branch) => total + branch.bankAccountCount,
        0
      ),
    }),
    [branches]
  )

  const editingBranch =
    !isCreating && editingId
      ? (branches.find((branch) => branch.id === editingId) ?? null)
      : null

  function openCreate() {
    setEditingId(null)
    setIsCreating(true)
    setDialogOpen(true)
  }

  function openEdit(branch: BranchRow) {
    setEditingId(branch.id)
    setIsCreating(false)
    setDialogOpen(true)
  }

  async function handleSave(draft: BranchDraft, branchId: string | null) {
    const { isDefault, ...fields } = draft
    if (!isCreating && !branchId) {
      // An edit without an id must never fall through to creating a branch.
      throw new Error("This branch is no longer available to edit. Close the dialog and try again.")
    }
    if (branchId) {
      await updateBranch.mutateAsync({ id: branchId, ...fields })
      setNotice(`“${draft.name}” updated.`)
    } else {
      await createBranch.mutateAsync({ ...fields, isDefault })
      setNotice(`“${draft.name}” added.`)
    }
    setDialogOpen(false)
  }

  async function setDefault(branch: BranchRow) {
    if (setDefaultBranch.isPending) return
    try {
      await setDefaultBranch.mutateAsync(branch.id)
      setNotice(`“${branch.name}” is now the default branch.`)
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Could not set the default."
      )
    }
  }

  return (
    <main className="mx-auto size-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="text-2xl font-semibold tracking-tight">Branches</h1>
            <p className="max-w-2xl text-sm text-muted-foreground">
              Directory built from <code>branch</code>. A branch scopes courses,
              students, invoices, payments, receipts and bank accounts.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={() => void branchesQuery.refetch()}
              disabled={branchesQuery.isFetching}
            >
              <RefreshCwIcon
                data-icon="inline-start"
                className={branchesQuery.isFetching ? "animate-spin" : undefined}
              />
              {branchesQuery.isFetching ? "Refreshing" : "Refresh"}
            </Button>
            <Button onClick={openCreate}>
              <PlusIcon data-icon="inline-start" />
              Add branch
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
            icon={<MapPinIcon aria-hidden="true" />}
            value={summary.total}
            label="Branches"
            hint="In your scope"
          />
          <SummaryCard
            icon={<StarIcon aria-hidden="true" />}
            value={summary.defaultName}
            label="Default branch"
            hint="Receives transfers by default"
            isText
          />
          <SummaryCard
            icon={<BookOpenIcon aria-hidden="true" />}
            value={summary.coursePlacements}
            label="Course placements"
            hint="Across all branches"
          />
          <SummaryCard
            icon={<LandmarkIcon aria-hidden="true" />}
            value={summary.bankAccounts}
            label="Bank accounts"
            hint="Branch-scoped destinations"
          />
        </div>

        <Card className="gap-0 py-0">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 border-b px-4 py-4 sm:px-6">
            <div className="flex flex-col gap-0.5">
              <CardTitle className="flex items-center gap-2">
                <Building2Icon
                  className="size-4 text-muted-foreground"
                  aria-hidden="true"
                />
                Branch directory
              </CardTitle>
              <CardDescription>
                {filtered.length} of {branches.length}{" "}
                {branches.length === 1 ? "branch" : "branches"}
              </CardDescription>
            </div>
            <div className="relative w-full sm:w-72">
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search by name, address or phone"
                aria-label="Search branches"
                className="pl-8"
              />
            </div>
          </CardHeader>

          {branchesQuery.isRefetchError ? (
            <RefreshFailedNotice
              what="branches"
              message={branchesQuery.error.message}
              retrying={branchesQuery.isFetching}
              onRetry={() => void branchesQuery.refetch()}
            />
          ) : null}

          {branchesQuery.isPending ? (
            <BranchesSkeleton />
          ) : branchesQuery.isLoadingError ? (
            <div
              role="alert"
              className="flex flex-col items-center gap-3 px-4 py-16 text-center"
            >
              <p className="text-sm font-medium">Could not load branches</p>
              <p className="max-w-md text-sm text-muted-foreground">
                {branchesQuery.error.message}
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void branchesQuery.refetch()}
              >
                Try again
              </Button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
                <MapPinIcon className="size-5" aria-hidden="true" />
              </div>
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">
                  {branches.length === 0 ? "No branches yet" : "No branches match"}
                </p>
                <p className="max-w-md text-sm text-muted-foreground">
                  {branches.length === 0
                    ? "Add the first branch, or ask an administrator if you expected to see one."
                    : "Try a different name, address or phone number."}
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSearch("")}
                disabled={search.length === 0}
              >
                Clear search
              </Button>
            </div>
          ) : (
            <BranchesTable
              branches={filtered}
              onEdit={openEdit}
              onSetDefault={setDefault}
              settingDefault={setDefaultBranch.isPending}
            />
          )}

          <div className="flex items-start gap-2 border-t px-4 py-3 text-xs text-muted-foreground sm:px-6">
            <InfoIcon className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Exactly one branch is the default. A branch is never deleted,
              because students, courses and bank accounts refer to it. Counts
              show active students, courses that are not archived and active
              bank accounts.
            </span>
          </div>
        </Card>
      </div>

      <BranchFormDialog
        open={dialogOpen}
        branch={editingBranch}
        isCreating={isCreating}
        existingNames={branches.map((branch) => branch.name.toLowerCase())}
        onOpenChange={(open) => {
          setDialogOpen(open)
          if (!open) setEditingId(null)
        }}
        onSave={handleSave}
      />
    </main>
  )
}

function BranchesTable({
  branches,
  onEdit,
  onSetDefault,
  settingDefault,
}: {
  branches: BranchRow[]
  onEdit: (branch: BranchRow) => void
  onSetDefault: (branch: BranchRow) => void
  /** One change of the default at a time, so the notice always names the branch that is now the default. */
  settingDefault: boolean
}) {
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="h-11 pl-4 text-muted-foreground sm:pl-6">
            Branch
          </TableHead>
          <TableHead className="text-muted-foreground">Address</TableHead>
          <TableHead className="text-muted-foreground">Phone</TableHead>
          <TableHead className="text-right text-muted-foreground">
            Students
          </TableHead>
          <TableHead className="text-right text-muted-foreground">
            Courses
          </TableHead>
          <TableHead className="text-right text-muted-foreground">
            Bank accts
          </TableHead>
          <TableHead className="text-muted-foreground">Created</TableHead>
          <TableHead className="w-12 pr-4 text-right sm:pr-6">
            <span className="sr-only">Actions</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {branches.map((branch) => {
          return (
            <TableRow key={branch.id}>
              <TableCell className="py-3 pl-4 sm:pl-6">
                <div className="flex flex-col gap-1">
                  <span className="font-medium">{branch.name}</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {branch.isDefault ? (
                      <Badge
                        variant="outline"
                        className="rounded-full border-primary/20 bg-primary/10 text-primary"
                      >
                        <StarIcon aria-hidden="true" />
                        Default
                      </Badge>
                    ) : null}
                  </div>
                </div>
              </TableCell>
              <TableCell className="max-w-[200px] text-muted-foreground">
                {branch.address ?? "—"}
              </TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">
                {branch.phone ?? "—"}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {branch.studentCount}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {branch.courseCount}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {branch.bankAccountCount}
              </TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">
                {formatCreated(branch.createdAt)}
              </TableCell>
              <TableCell className="pr-4 text-right sm:pr-6">
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Actions for ${branch.name}`}
                      />
                    }
                  >
                    <EllipsisVerticalIcon
                      className="size-4"
                      aria-hidden="true"
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-60">
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>{branch.name}</DropdownMenuLabel>
                      <DropdownMenuItem onClick={() => onEdit(branch)}>
                        <PencilIcon aria-hidden="true" />
                        Edit branch
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={
                          branch.isDefault || !branch.isActive || settingDefault
                        }
                        onClick={() => onSetDefault(branch)}
                      >
                        <StarIcon aria-hidden="true" />
                        Set as default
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

function BranchesSkeleton() {
  return (
    <div className="flex flex-col">
      {Array.from({ length: 5 }).map((_, index) => (
        <div
          key={index}
          className="flex items-center gap-4 border-b px-4 py-3 last:border-0 sm:px-6"
        >
          <Skeleton className="h-3.5 w-32" />
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3.5 w-28" />
          <Skeleton className="ml-auto h-3.5 w-10" />
          <Skeleton className="h-3.5 w-10" />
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
  isText,
}: {
  icon: ReactNode
  value: number | string
  label: string
  hint: string
  isText?: boolean
}) {
  return (
    <Card size="sm" className="gap-1.5">
      <CardHeader className="flex flex-row items-center gap-2">
        <div className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-primary/10 text-primary [&>svg]:size-4">
          {icon}
        </div>
        <span
          className={
            isText
              ? "truncate text-lg font-semibold"
              : "text-2xl font-semibold tabular-nums"
          }
        >
          {value}
        </span>
      </CardHeader>
      <div className="flex flex-col gap-0.5 px-4">
        <span className="text-sm font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
    </Card>
  )
}
